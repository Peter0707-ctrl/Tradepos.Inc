import { NextRequest, NextResponse } from "next/server";

// Exploit scanner paths, secrets, backups, and hidden API doc endpoints
const BLOCKED_PATH_PATTERNS = [
  /\.env(\..+)?$/i,
  /\.git(\/.*)?$/i,
  /\.aws(\/.*)?$/i,
  /\.ssh(\/.*)?$/i,
  /\.php(\/.*)?$/i,
  /\.js\.map$/i,
  /\.css\.map$/i,
  /\.sql(\.gz)?$/i,
  /\.bak$/i,
  /\.old$/i,
  /\.tar(\.gz)?$/i,
  /\.zip$/i,
  /\/wp-admin/i,
  /\/wp-login/i,
  /\/wp-content/i,
  /\/wp-includes/i,
  /\/xmlrpc\.php/i,
  /\/phpmyadmin/i,
  /\/pma/i,
  /\/adminer/i,
  /\/cgi-bin/i,
  /\/actuator/i,
  /\/eval-stdin/i,
  /\/vendor\/phpunit/i,
  /\/\.ds_store/i,
  /^\/docs(\/.*)?$/i,
  /^\/redoc(\/.*)?$/i,
  /^\/openapi\.json$/i,
  /^\/swagger(\/.*)?$/i,
  /^\/api\/docs(\/.*)?$/i,
  /^\/api\/openapi\.json$/i,
  /^\/api\/v1(\/.*)?$/i,
  /^\/api\/gql(\/.*)?$/i,
  /^\/graphql(\/.*)?$/i,
  /^\/graphiql(\/.*)?$/i,
  /^\/api\/requestlogs(\/.*)?$/i,
  /^\/api\/postman(\.json)?$/i,
  /^\/(config|package|composer)\.json$/i,
  /^\/pom\.xml$/i,
  /^\/(server-status|telescope|horizon|debug|_profiler|console|metrics|trace\.axd)(\/.*)?$/i,
  /^\/\.well-known\/(?!apple-app-site-association|assetlinks\.json|acme-challenge\/).+/i,
];

const SCANNER_UA_PATTERN =
  /(sqlmap|nikto|nuclei|acunetix|nessus|zgrab|gobuster|dirbuster|feroxbuster|wpscan|masscan|havij|hydra|medusa|metasploit)/i;

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]);

const EXACT_ALLOWED_HOSTS = new Set([
  "crestpos.business",
  "www.crestpos.business",
  "tradeposinc-production.up.railway.app",
]);

interface EdgeBucket {
  count: number;
  resetAt: number;
}

const globalForEdge = globalThis as unknown as {
  __tradeposEdgeRateMap?: Map<string, EdgeBucket>;
};

function getEdgeRateMap(): Map<string, EdgeBucket> {
  if (!globalForEdge.__tradeposEdgeRateMap) {
    globalForEdge.__tradeposEdgeRateMap = new Map();
  }
  return globalForEdge.__tradeposEdgeRateMap;
}

function getEdgeClientIp(request: NextRequest): string {
  if (request.headers.get("cf-ray")) {
    const cfIp = request.headers.get("cf-connecting-ip")?.trim();
    if (cfIp) return cfIp.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const last = xff.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
    if (last) return last.slice(0, 64);
  }
  return "unknown";
}

function isRateLimitedAtEdge(key: string, maxRequests: number, windowMs: number): number {
  const map = getEdgeRateMap();
  const now = Date.now();
  if (map.size > 4000) {
    for (const [k, v] of map) {
      if (v.resetAt <= now) map.delete(k);
    }
  }
  const existing = map.get(key);
  if (!existing || existing.resetAt <= now) {
    map.set(key, { count: 1, resetAt: now + windowMs });
    return 0;
  }
  existing.count += 1;
  if (existing.count > maxRequests) {
    return Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  }
  return 0;
}

function isTrustedOrigin(origin: string, requestHost: string): boolean {
  try {
    const parsed = new URL(origin);
    const originHost = parsed.host.toLowerCase();

    if (EXACT_ALLOWED_HOSTS.has(originHost)) return true;

    if (process.env.NODE_ENV !== "production") {
      if (originHost === requestHost.toLowerCase()) return true;
      if (
        originHost === "localhost" ||
        originHost.startsWith("localhost:") ||
        originHost.startsWith("127.0.0.1:")
      ) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method.toUpperCase();
  const userAgent = request.headers.get("user-agent") || "";

  // 1. Enforce allowed HTTP methods
  if (!ALLOWED_METHODS.has(method)) {
    return new NextResponse("Method Not Allowed", { status: 405 });
  }

  // 2. Reject forged internal Next.js middleware headers (CVE defense-in-depth)
  if (
    request.headers.has("x-middleware-subrequest") ||
    request.headers.has("x-middleware-rewrite") ||
    request.headers.has("x-middleware-next") ||
    request.headers.has("x-middleware-invoke")
  ) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // 3. Block spoofed Next.js Server Action exploit probes (TradePOS uses REST handlers only)
  if (request.headers.has("next-action") || request.headers.has("x-action-encrypted")) {
    return NextResponse.json({ error: "Unsupported request header" }, { status: 400 });
  }

  // 4. Reject known offensive vulnerability scanners early
  if (SCANNER_UA_PATTERN.test(userAgent)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // 5. Reject path traversal & null-byte injection attacks
  const rawPath = request.url;
  if (
    rawPath.includes("..") ||
    rawPath.includes("%2e%2e") ||
    rawPath.includes("%2E%2E") ||
    rawPath.includes("%00")
  ) {
    return new NextResponse("Forbidden: Invalid Path", { status: 403 });
  }

  // 6. Block vulnerability scanners & hidden API docs paths
  for (const pattern of BLOCKED_PATH_PATTERNS) {
    if (pattern.test(pathname)) {
      return new NextResponse("Not Found", { status: 404 });
    }
  }

  // 7. Edge flood throttling & payload caps on API endpoints
  if (pathname.startsWith("/api/")) {
    const isUploadRoute = pathname === "/api/uploads/avatar";
    const maxBytes = isUploadRoute ? 2_621_440 : 524_288; // 2.5MB upload vs 512KB JSON
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const len = Number(contentLengthHeader);
      if (Number.isFinite(len) && len > maxBytes) {
        return NextResponse.json({ error: "Payload Too Large" }, { status: 413 });
      }
    }

    const clientIp = getEdgeClientIp(request);
    const isHighRiskAuth = pathname.startsWith("/api/auth/") && pathname !== "/api/auth/me";
    const isWebhook = pathname === "/api/billing/ipn" || pathname === "/api/pesapal/ipn";

    if (isHighRiskAuth) {
      const retryAfter = isRateLimitedAtEdge(`auth:${clientIp}`, 25, 10_000);
      if (retryAfter > 0) {
        return NextResponse.json(
          { error: "Too many requests" },
          { status: 429, headers: { "Retry-After": String(retryAfter) } }
        );
      }
    } else if (!isWebhook) {
      const retryAfter = isRateLimitedAtEdge(`api:${clientIp}`, 120, 10_000);
      if (retryAfter > 0) {
        return NextResponse.json(
          { error: "Rate limit exceeded" },
          { status: 429, headers: { "Retry-After": String(retryAfter) } }
        );
      }
    }

    // 8. CSRF & strict CORS / Origin validation
    const isStateChanging =
      method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
    const secFetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
    if (isStateChanging && !isWebhook && secFetchSite === "cross-site") {
      return NextResponse.json({ error: "Forbidden cross-site request" }, { status: 403 });
    }

    const origin = request.headers.get("origin");
    const host = request.headers.get("host") || "";

    if (method === "OPTIONS") {
      const headers = new Headers({
        "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Vary": "Origin",
      });
      if (origin && isTrustedOrigin(origin, host)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Credentials", "true");
      }
      return new NextResponse(null, { status: 204, headers });
    }

    if (origin && !isWebhook) {
      if (!isTrustedOrigin(origin, host)) {
        return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
      }
      const response = NextResponse.next();
      response.headers.set("Access-Control-Allow-Origin", origin);
      response.headers.set("Access-Control-Allow-Credentials", "true");
      response.headers.set("Vary", "Origin");
      return response;
    }
  }

  // 9. Standard security headers
  const response = NextResponse.next();
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  response.headers.set("X-Permitted-Cross-Domain-Policies", "none");
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|favicon-.*\\.png|sitemap\\.xml|robots\\.txt|icons/|sw\\.js|pwa-init\\.js|manifest\\.json).*)",
  ],
};
