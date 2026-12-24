import {
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "crypto";
import { promisify } from "util";
import { NextRequest, NextResponse } from "next/server";
import { isDatabaseConfigured, withSystemDb } from "./db";
import { resolveSecret } from "./secretVault";

const scryptAsync = promisify(scrypt);
const MAX_SECRET_INPUT_LEN = 256;

export type AppRole =
  | "OWNER"
  | "MANAGER"
  | "ACCOUNTANT"
  | "CASHIER"
  | "STOREKEEPER"
  | "SUPER_ADMIN";

export interface AuthenticatedSession {
  sessionId: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  role: AppRole;
  businessId: string;
  branchId: string;
  avatar?: string;
  effectiveTenantId: string | null;
  impersonatingTenantId: string | null;
  isSuperAdmin: boolean;
}

export const SESSION_COOKIE_NAME = "tradepos_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const globalForAuth = globalThis as unknown as {
  __tradeposEphemeralSessionSecret?: string;
};

function getSessionSigningSecret(): string | null {
  const configured =
    resolveSecret("SESSION_SECRET") ||
    resolveSecret("TRADEPOS_VAULT_MASTER_KEY") ||
    resolveSecret("VAULT_MASTER_KEY");

  if (configured && configured.length >= 16) {
    return configured;
  }

  if (
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    return null;
  }

  if (!globalForAuth.__tradeposEphemeralSessionSecret) {
    globalForAuth.__tradeposEphemeralSessionSecret = randomBytes(32).toString("hex");
  }
  return globalForAuth.__tradeposEphemeralSessionSecret;
}

function sanitizeIpToken(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^::ffff:/i, "").replace(/[^0-9a-fA-F.:]/g, "").slice(0, 64);
  if (!cleaned || cleaned.length < 3) return null;
  return cleaned;
}

export function getClientIp(req: NextRequest): string {
  // Prefer Cloudflare edge-verified client IP when proxied through Cloudflare
  if (req.headers.get("cf-ray")) {
    const cfIp = sanitizeIpToken(req.headers.get("cf-connecting-ip"));
    if (cfIp) return cfIp;
  }

  const realIp = sanitizeIpToken(req.headers.get("x-real-ip"));
  if (realIp) return realIp;

  // Use the right-most proxy-appended IP in X-Forwarded-For to resist left-side header spoofing
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((p) => sanitizeIpToken(p)).filter(Boolean) as string[];
    const lastHop = parts.at(-1);
    if (lastHop) return lastHop;
  }

  return "unknown";
}

export async function hashSecret(plain: string): Promise<string> {
  if (plain.length > MAX_SECRET_INPUT_LEN) {
    throw new Error("Input exceeds maximum password length.");
  }
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(plain, salt, 64)) as Buffer;
  return `scrypt$v1$${salt}$${derived.toString("hex")}`;
}

export async function verifySecretHash(plain: string, storedHash: string): Promise<boolean> {
  if (!plain || !storedHash || plain.length > MAX_SECRET_INPUT_LEN) return false;

  if (storedHash.startsWith("scrypt$v1$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 4) return false;
    const salt = parts[2];
    const expectedHex = parts[3];
    if (!salt || !expectedHex) return false;
    try {
      const derived = (await scryptAsync(plain, salt, 64)) as Buffer;
      const expected = Buffer.from(expectedHex, "hex");
      if (derived.length !== expected.length) return false;
      return timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  // Optional 64-char SHA-256 format support strictly for ADMIN_PASSWORD_HASH env var
  if (/^[0-9a-f]{64}$/i.test(storedHash)) {
    const actual = createHash("sha256").update(plain).digest("hex");
    return timingSafeEqual(
      Buffer.from(actual, "utf-8"),
      Buffer.from(storedHash.toLowerCase(), "utf-8")
    );
  }

  return false;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function signToken(rawToken: string): string | null {
  const secret = getSessionSigningSecret();
  if (!secret) return null;
  const sig = createHmac("sha256", secret).update(rawToken).digest("base64url");
  return `${rawToken}.${sig}`;
}

function verifySignedToken(cookieValue: string): string | null {
  const secret = getSessionSigningSecret();
  if (!secret || !cookieValue) return null;
  const dotIdx = cookieValue.indexOf(".");
  if (dotIdx <= 10) return null;
  const rawToken = cookieValue.slice(0, dotIdx);
  const sig = cookieValue.slice(dotIdx + 1);
  if (!rawToken || !sig) return null;

  const expectedSig = createHmac("sha256", secret)
    .update(rawToken)
    .digest("base64url");
  const sigBuf = Buffer.from(sig, "utf-8");
  const expBuf = Buffer.from(expectedSig, "utf-8");
  if (sigBuf.length !== expBuf.length) return null;
  if (!timingSafeEqual(sigBuf, expBuf)) return null;
  return rawToken;
}

export async function createServerSession(params: {
  userId: string;
  tenantId: string | null;
  role: AppRole;
  ipAddress: string;
  userAgent: string;
  impersonatingTenantId?: string | null;
}): Promise<string> {
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = sha256Hex(rawToken);
  const signedCookie = signToken(rawToken);
  if (!signedCookie) {
    throw new Error("Session signing secret is not configured.");
  }

  await withSystemDb(async (client) => {
    await client.query(
      `INSERT INTO sessions (id, user_id, tenant_id, impersonating_tenant_id, role, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW() + ($8 || ' seconds')::interval)`,
      [
        tokenHash,
        params.userId,
        params.tenantId,
        params.impersonatingTenantId || null,
        params.role,
        params.ipAddress,
        params.userAgent.slice(0, 500),
        String(SESSION_TTL_SECONDS),
      ]
    );
  });

  return signedCookie;
}

export function attachSessionCookie(res: NextResponse, req: NextRequest, cookieValue: string): void {
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const isSecure = process.env.NODE_ENV === "production" || proto === "https";
  res.cookies.set(SESSION_COOKIE_NAME, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(res: NextResponse, req: NextRequest): void {
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const isSecure = process.env.NODE_ENV === "production" || proto === "https";
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    maxAge: 0,
  });
}

export async function destroyServerSession(req: NextRequest): Promise<void> {
  if (!isDatabaseConfigured()) return;
  const cookieVal = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!cookieVal) return;
  const rawToken = verifySignedToken(cookieVal);
  if (!rawToken) return;
  const tokenHash = sha256Hex(rawToken);
  await withSystemDb(async (client) => {
    await client.query("DELETE FROM sessions WHERE id = $1", [tokenHash]);
  });
}

export async function invalidateUserSessions(
  userId: string,
  exceptSessionId?: string
): Promise<void> {
  if (!isDatabaseConfigured() || !userId) return;
  await withSystemDb(async (client) => {
    if (exceptSessionId) {
      await client.query(
        `DELETE FROM sessions WHERE user_id = $1 AND id <> $2`,
        [userId, exceptSessionId]
      );
    } else {
      await client.query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
    }
  });
}

export async function getAuthenticatedSession(
  req: NextRequest
): Promise<AuthenticatedSession | null> {
  if (!isDatabaseConfigured()) return null;
  const cookieVal = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!cookieVal) return null;
  const rawToken = verifySignedToken(cookieVal);
  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  return withSystemDb(async (client) => {
    const res = await client.query<{
      session_id: string;
      user_id: string;
      tenant_id: string | null;
      impersonating_tenant_id: string | null;
      role: AppRole;
      u_role: AppRole | null;
      u_name: string | null;
      u_email: string | null;
      u_phone: string | null;
      u_branch_id: string | null;
      u_avatar: string | null;
      u_status: string | null;
    }>(
      `SELECT s.id AS session_id, s.user_id, s.tenant_id, s.impersonating_tenant_id, s.role,
              u.role AS u_role, u.name AS u_name, u.email AS u_email, u.phone AS u_phone,
              u.branch_id AS u_branch_id, u.avatar_url AS u_avatar, u.status AS u_status
       FROM sessions s
       LEFT JOIN users u ON u.id = s.user_id
       WHERE s.id = $1 AND s.expires_at > NOW()`,
      [tokenHash]
    );

    const row = res.rows[0];
    if (!row) return null;

    if (row.role === "SUPER_ADMIN") {
      const adminEmail = resolveSecret("ADMIN_EMAIL") || "";
      return {
        sessionId: row.session_id,
        userId: row.user_id,
        name: "Platform Administrator",
        email: adminEmail,
        phone: "",
        role: "SUPER_ADMIN",
        businessId: row.impersonating_tenant_id || "",
        branchId: "",
        effectiveTenantId: row.impersonating_tenant_id || null,
        impersonatingTenantId: row.impersonating_tenant_id || null,
        isSuperAdmin: true,
      };
    }

    if (!row.tenant_id || row.u_status === "Suspended" || !row.u_name) {
      return null;
    }

    // Always enforce live DB role so role changes / demotions apply immediately
    const liveRole: AppRole =
      row.u_role && row.u_role !== "SUPER_ADMIN" ? row.u_role : row.role;

    return {
      sessionId: row.session_id,
      userId: row.user_id,
      name: row.u_name,
      email: row.u_email || "",
      phone: row.u_phone || "",
      role: liveRole,
      businessId: row.tenant_id,
      branchId: row.u_branch_id || "",
      avatar: row.u_avatar || undefined,
      effectiveTenantId: row.tenant_id,
      impersonatingTenantId: null,
      isSuperAdmin: false,
    };
  });
}

export function isRoleAllowed(role: AppRole, allowed?: AppRole[]): boolean {
  if (!allowed || allowed.length === 0) return true;
  if (role === "SUPER_ADMIN" && allowed.includes("SUPER_ADMIN")) return true;
  return allowed.includes(role);
}

export async function checkPersistentRateLimit(
  attemptKey: string
): Promise<{ blocked: boolean; retryAfterSeconds: number; failCount: number }> {
  if (!isDatabaseConfigured()) {
    return { blocked: false, retryAfterSeconds: 0, failCount: 0 };
  }
  return withSystemDb(async (client) => {
    const res = await client.query<{ fail_count: number; locked_until: Date | null }>(
      `SELECT fail_count, locked_until FROM login_attempts WHERE attempt_key = $1`,
      [attemptKey]
    );
    const row = res.rows[0];
    if (!row || !row.locked_until) {
      return { blocked: false, retryAfterSeconds: 0, failCount: row?.fail_count || 0 };
    }
    const diffMs = row.locked_until.getTime() - Date.now();
    if (diffMs > 0) {
      return {
        blocked: true,
        retryAfterSeconds: Math.ceil(diffMs / 1000),
        failCount: row.fail_count,
      };
    }
    await client.query(`DELETE FROM login_attempts WHERE attempt_key = $1`, [attemptKey]);
    return { blocked: false, retryAfterSeconds: 0, failCount: 0 };
  });
}

export async function recordPersistentFailedAttempt(
  attemptKey: string,
  maxAttempts = 5,
  lockMinutes = 15
): Promise<{ failCount: number; blocked: boolean; attemptsLeft: number }> {
  if (!isDatabaseConfigured()) {
    return { failCount: 1, blocked: false, attemptsLeft: maxAttempts - 1 };
  }
  return withSystemDb(async (client) => {
    const res = await client.query<{ fail_count: number }>(
      `INSERT INTO login_attempts (attempt_key, fail_count, locked_until, updated_at)
       VALUES ($1, 1, CASE WHEN $2 <= 1 THEN NOW() + ($3 || ' minutes')::interval ELSE NULL END, NOW())
       ON CONFLICT (attempt_key) DO UPDATE SET
         fail_count = login_attempts.fail_count + 1,
         locked_until = CASE
           WHEN login_attempts.fail_count + 1 >= $2
           THEN NOW() + ($3 || ' minutes')::interval
           ELSE login_attempts.locked_until
         END,
         updated_at = NOW()
       RETURNING fail_count`,
      [attemptKey, maxAttempts, String(lockMinutes)]
    );
    const failCount = res.rows[0]?.fail_count || 1;
    const blocked = failCount >= maxAttempts;
    return {
      failCount,
      blocked,
      attemptsLeft: Math.max(0, maxAttempts - failCount),
    };
  });
}

export async function clearPersistentAttempts(attemptKey: string): Promise<void> {
  if (!isDatabaseConfigured()) return;
  await withSystemDb(async (client) => {
    await client.query("DELETE FROM login_attempts WHERE attempt_key = $1", [attemptKey]);
  });
}
