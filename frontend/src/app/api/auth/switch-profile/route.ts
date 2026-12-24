import { NextRequest, NextResponse } from "next/server";
import {
  checkPersistentRateLimit,
  clearPersistentAttempts,
  getAuthenticatedSession,
  getClientIp,
  recordPersistentFailedAttempt,
  verifySecretHash,
  type AppRole,
} from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withSystemDb } from "@/lib/db";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const targetUserId = String(body?.targetUserId || body?.employeeId || "").trim();
    const targetRole = String(body?.targetRole || "").trim().toUpperCase();
    const pin = String(body?.pin || "").trim();

    if (!pin || !/^\d{4}$/.test(pin)) {
      return NextResponse.json(
        { error: "Tafadhali weka PIN sahihi ya tarakimu 4." },
        { status: 400 }
      );
    }

    const clientIp = getClientIp(req);
    const rateKey = `pin:${session.effectiveTenantId}:${clientIp}`;
    const ipRateKey = `pin:ip:${clientIp}`;
    const [limit, ipLimit] = await Promise.all([
      checkPersistentRateLimit(rateKey),
      checkPersistentRateLimit(ipRateKey),
    ]);
    if (limit.blocked || ipLimit.blocked) {
      return NextResponse.json(
        { error: "Majaribio mengi ya PIN yasiyo sahihi. Jaribu tena baadae." },
        { status: 429 }
      );
    }

    const tenantId = session.effectiveTenantId;

    const switched = await withSystemDb(async (client) => {
      const candidates = await client.query<{
        id: string;
        tenant_id: string;
        branch_id: string | null;
        name: string;
        email: string;
        phone: string;
        pin_hash: string | null;
        role: AppRole;
        avatar_url: string | null;
        status: string;
      }>(
        `SELECT id, tenant_id, branch_id, name, email, phone, pin_hash, role, avatar_url, status
         FROM users
         WHERE tenant_id = $1 AND status = 'Active'
           AND (
             ($2 <> '' AND id = $2)
             OR ($2 = '' AND $3 <> '' AND role = $3)
           )`,
        [tenantId, targetUserId, targetRole]
      );

      let matched: (typeof candidates.rows)[number] | null = null;
      for (const row of candidates.rows) {
        if (row.pin_hash && (await verifySecretHash(pin, row.pin_hash))) {
          matched = row;
          break;
        }
      }

      if (!matched) {
        return null;
      }

      const safeRole: AppRole = matched.role === "SUPER_ADMIN" ? "OWNER" : matched.role;

      if (!session.isSuperAdmin) {
        await client.query(
          `UPDATE sessions SET user_id = $1, role = $2 WHERE id = $3`,
          [matched.id, safeRole, session.sessionId]
        );
      }

      await client.query(`UPDATE users SET last_active = 'Sasa hivi' WHERE id = $1`, [
        matched.id,
      ]);

      await recordAuditLog(client, {
        tenantId,
        userName: matched.name,
        action: "PROFILE_SWITCHED",
        details: `Akaunti imebadilishwa kwenda ${matched.name} (${safeRole}) kwa uthibitisho wa PIN`,
        ipAddress: clientIp,
      });

      return {
        id: matched.id,
        name: matched.name,
        email: matched.email,
        phone: matched.phone,
        role: safeRole,
        businessId: matched.tenant_id,
        branchId: matched.branch_id || "",
        avatar: matched.avatar_url || undefined,
      };
    });

    if (!switched) {
      await Promise.all([
        recordPersistentFailedAttempt(rateKey, 5, 10),
        recordPersistentFailedAttempt(ipRateKey, 15, 15),
      ]);
      return NextResponse.json(
        { error: "PIN uliyoweka si sahihi au haijawekwa kwa mtumiaji huyu." },
        { status: 401 }
      );
    }

    await clearPersistentAttempts(rateKey);

    return NextResponse.json({
      success: true,
      user: switched,
    });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kubadilisha akaunti." },
      { status: 500 }
    );
  }
}
