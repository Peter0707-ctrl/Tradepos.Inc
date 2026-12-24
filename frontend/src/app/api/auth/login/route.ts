import { NextRequest, NextResponse } from "next/server";
import {
  attachSessionCookie,
  checkPersistentRateLimit,
  clearPersistentAttempts,
  createServerSession,
  getClientIp,
  hashSecret,
  recordPersistentFailedAttempt,
  verifySecretHash,
  type AppRole,
} from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { isDatabaseConfigured, withSystemDb } from "@/lib/db";
import { resolveSecret } from "@/lib/secretVault";

// Constant-time dummy work when user isn't found
const DUMMY_HASH = hashSecret("tradepos-dummy-timing-guard-2026");

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const identifier = String(body?.email || body?.identifier || "").trim();
    const password = String(body?.password || "");

    if (!identifier || !password) {
      return NextResponse.json(
        { error: "Tafadhali weka barua pepe/namba ya simu na nenosiri." },
        { status: 400 }
      );
    }

    const clientIp = getClientIp(req);
    const userAgent = req.headers.get("user-agent") || "unknown";
    const normalizedId = identifier.toLowerCase();

    const adminEmail = resolveSecret("ADMIN_EMAIL");
    const adminHash = resolveSecret("ADMIN_PASSWORD_HASH");

    // 1. Check Super Admin authentication strictly via server env configuration
    if (adminEmail && adminHash && normalizedId === adminEmail.toLowerCase()) {
      const rateKey = `login:admin:${clientIp}`;
      const limit = await checkPersistentRateLimit(rateKey);
      if (limit.blocked) {
        const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
        return NextResponse.json(
          {
            error: `Majaribio mengi yasiyo sahihi. Tafadhali subiri dakika ${mins}.`,
          },
          { status: 429 }
        );
      }

      if (!verifySecretHash(password, adminHash)) {
        const res = await recordPersistentFailedAttempt(rateKey, 5, 15);
        return NextResponse.json(
          {
            error: res.blocked
              ? "Akaunti imefungwa kwa muda wa dakika 15 kwa usalama."
              : "Barua pepe au nenosiri si sahihi.",
          },
          { status: res.blocked ? 429 : 401 }
        );
      }

      await clearPersistentAttempts(rateKey);

      if (isDatabaseConfigured()) {
        const cookieVal = await createServerSession({
          userId: "super_admin",
          tenantId: null,
          role: "SUPER_ADMIN",
          ipAddress: clientIp,
          userAgent,
        });

        await withSystemDb(async (client) => {
          await recordAuditLog(client, {
            tenantId: null,
            userName: "Platform Administrator",
            action: "SUPER_ADMIN_LOGIN",
            details: "Msimamizi Mkuu ameingia kwenye mfumo.",
            ipAddress: clientIp,
          });
        });

        const response = NextResponse.json({
          success: true,
          isSuperAdmin: true,
          user: {
            id: "super_admin",
            name: "Platform Administrator",
            email: adminEmail,
            phone: "",
            role: "SUPER_ADMIN",
            businessId: "",
            branchId: "",
          },
        });
        attachSessionCookie(response, req, cookieVal);
        return response;
      }

      return NextResponse.json(
        { error: "Huduma ya hifadhidata haipo tayari." },
        { status: 503 }
      );
    }

    // 2. Standard Business User Authentication (PostgreSQL verified)
    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: "Huduma ya uthibitishaji haipatikani kwa sasa." },
        { status: 503 }
      );
    }

    const rateKey = `login:user:${clientIp}:${normalizedId.slice(0, 64)}`;
    const limit = await checkPersistentRateLimit(rateKey);
    if (limit.blocked) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      return NextResponse.json(
        {
          error: `Majaribio mengi yasiyo sahihi. Tafadhali subiri dakika ${mins}.`,
        },
        { status: 429 }
      );
    }

    const normalizedDigits = identifier.replace(/[^0-9]/g, "");
    const candidateUsers = await withSystemDb(async (client) => {
      const res = await client.query<{
        id: string;
        tenant_id: string;
        branch_id: string | null;
        name: string;
        email: string;
        phone: string;
        password_hash: string;
        role: AppRole;
        avatar_url: string | null;
        status: string;
      }>(
        `SELECT id, tenant_id, branch_id, name, email, phone, password_hash, role, avatar_url, status
         FROM users
         WHERE LOWER(email) = $1
            OR ($2 <> '' AND REGEXP_REPLACE(phone, '[^0-9]', '', 'g') = $2)
         LIMIT 5`,
        [normalizedId, normalizedDigits]
      );
      return res.rows;
    });

    let matchedUser: (typeof candidateUsers)[number] | null = null;
    for (const candidate of candidateUsers) {
      if (verifySecretHash(password, candidate.password_hash)) {
        matchedUser = candidate;
        break;
      }
    }

    if (!matchedUser) {
      // Equalize timing if no candidate row existed
      if (candidateUsers.length === 0) {
        verifySecretHash(password, DUMMY_HASH);
      }
      const res = await recordPersistentFailedAttempt(rateKey, 5, 15);
      return NextResponse.json(
        {
          error: res.blocked
            ? "Majaribio mengi yasiyo sahihi. Jaribu tena baada ya dakika 15."
            : "Barua pepe/namba ya simu au nenosiri si sahihi.",
        },
        { status: res.blocked ? 429 : 401 }
      );
    }

    if (matchedUser.status === "Suspended") {
      return NextResponse.json(
        {
          error:
            "Akaunti hii imesitishwa kwa sasa. Tafadhali wasiliana na msimamizi wa biashara yako.",
        },
        { status: 403 }
      );
    }

    await clearPersistentAttempts(rateKey);

    const safeRole: AppRole =
      matchedUser.role === "SUPER_ADMIN" ? "OWNER" : matchedUser.role;

    const cookieVal = await createServerSession({
      userId: matchedUser.id,
      tenantId: matchedUser.tenant_id,
      role: safeRole,
      ipAddress: clientIp,
      userAgent,
    });

    await withSystemDb(async (client) => {
      await client.query(`UPDATE users SET last_active = 'Sasa hivi' WHERE id = $1`, [
        matchedUser.id,
      ]);
      await recordAuditLog(client, {
        tenantId: matchedUser.tenant_id,
        userName: matchedUser.name,
        action: "USER_LOGIN",
        details: `${matchedUser.name} (${safeRole}) ameingia kwenye mfumo.`,
        ipAddress: clientIp,
      });
    });

    const response = NextResponse.json({
      success: true,
      isSuperAdmin: false,
      user: {
        id: matchedUser.id,
        name: matchedUser.name,
        email: matchedUser.email,
        phone: matchedUser.phone,
        role: safeRole,
        businessId: matchedUser.tenant_id,
        branchId: matchedUser.branch_id || "",
        avatar: matchedUser.avatar_url || undefined,
      },
    });
    attachSessionCookie(response, req, cookieVal);
    return response;
  } catch {
    return NextResponse.json(
      { error: "Hitilafu ya ndani wakati wa kuingia. Tafadhali jaribu tena." },
      { status: 500 }
    );
  }
}
