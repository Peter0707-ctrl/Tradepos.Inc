import { NextRequest, NextResponse } from "next/server";

// Common exploit scanner paths, hidden files, and API documentation endpoints
const BLOCKED_PATH_PATTERNS = [
  /\.env(\..+)?$/i,
  /\.git(\/.*)?$/i,
  /\.aws(\/.*)?$/i,
  /\.ssh(\/.*)?$/i,
  /\.php(\/.*)?$/i,
  /\.js\.map$/i,
  /\.css\.map$/i,
  /\/wp-admin/i,
  /\/wp-login/i,
  /\/wp-content/i,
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
];

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]);

const EXACT_ALLOWED_HOSTS = new Set([
  "crestpos.business",
  "www.crestpos.business",
  "tradeposinc-production.up.railway.app",
]);

function isTrustedOrigin(origin: string, requestHost: string): boolean {
  try {
    const parsed = new URL(origin);
    const originHost = parsed.host.toLowerCase();
    const reqHostLower = requestHost.toLowerCase();

    if (originHost === reqHostLower) return true;
    if (EXACT_ALLOWED_HOSTS.has(originHost)) return true;

    if (process.env.NODE_ENV !== "production") {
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

  // 4. Reject path traversal attacks
  const rawPath = request.url;
  if (
    rawPath.includes("..") ||
    rawPath.includes("%2e%2e") ||
    rawPath.includes("%2E%2E") ||
    rawPath.includes("%00")
  ) {
    return new NextResponse("Forbidden: Invalid Path", { status: 403 });
  }

  // 5. Block vulnerability scanners & hidden API docs paths
  for (const pattern of BLOCKED_PATH_PATTERNS) {
    if (pattern.test(pathname)) {
      return new NextResponse("Not Found", { status: 404 });
    }
  }

  // 6. Strict CORS & Origin verification for /api/*
  if (pathname.startsWith("/api/")) {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host") || "";
    const isWebhook = pathname === "/api/pesapal/ipn";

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

  // 7. Standard security headers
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
    "/((?!_next/static|_next/image|favicon\\.ico|favicon-.*\\.png|sitemap\\.xml|robots\\.txt|icons/|sw\\.js|manifest\\.json).*)",
  ],
};
