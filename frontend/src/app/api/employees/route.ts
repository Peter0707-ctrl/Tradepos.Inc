import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  getAuthenticatedSession,
  getClientIp,
  hashSecret,
  invalidateUserSessions,
  isRoleAllowed,
} from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withSystemDb, withTenantDb } from "@/lib/db";
import { safeImageUrl, sanitizeText } from "@/lib/validate";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, ["OWNER", "MANAGER", "SUPER_ADMIN"])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const name = sanitizeText(body?.name, 120);
    const email = sanitizeText(body?.email, 160).toLowerCase();
    const phone = sanitizeText(body?.phone, 40);
    const password = String(body?.password || "");
    const pin = String(body?.pin || "").trim();
    const branch = sanitizeText(body?.branch || "Main Branch", 100) || "Main Branch";
    const requestedRole = String(body?.role || "CASHIER").toUpperCase();

    // Privilege boundary: Only OWNER or SUPER_ADMIN can provision another OWNER
    const canAssignOwner = session.role === "OWNER" || session.isSuperAdmin;
    const allowedStaffRoles = canAssignOwner
      ? ["OWNER", "MANAGER", "ACCOUNTANT", "CASHIER", "STOREKEEPER"]
      : ["MANAGER", "ACCOUNTANT", "CASHIER", "STOREKEEPER"];
    if (requestedRole === "SUPER_ADMIN") {
      return NextResponse.json({ error: "Forbidden role assignment." }, { status: 403 });
    }
    if (requestedRole === "OWNER" && !canAssignOwner) {
      return NextResponse.json(
        { error: "Mmiliki wa biashara pekee anaweza kuunda akaunti ya OWNER." },
        { status: 403 }
      );
    }
    const role = allowedStaffRoles.includes(requestedRole) ? requestedRole : "CASHIER";

    if (!name || !email || !phone) {
      return NextResponse.json(
        { error: "Jina, barua pepe, na namba ya simu vinahitajika." },
        { status: 400 }
      );
    }

    if (password.length < 8 || password.length > 128) {
      return NextResponse.json(
        { error: "Nenosiri la mfanyakazi linapaswa kuwa kati ya herufi 8 na 128." },
        { status: 400 }
      );
    }

    if (pin && !/^\d{4}$/.test(pin)) {
      return NextResponse.json(
        { error: "PIN lazima iwe tarakimu 4 za namba." },
        { status: 400 }
      );
    }

    // Check email uniqueness across tenants
    const dup = await withSystemDb(async (client) => {
      const check = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1`,
        [email]
      );
      return check.rows.length > 0;
    });

    if (dup) {
      return NextResponse.json(
        { error: "Barua pepe hii tayari inatumika na mtumiaji mwingine." },
        { status: 409 }
      );
    }

    const tenantId = session.effectiveTenantId;
    const id = `emp-${randomUUID().slice(0, 12)}`;
    const passwordHash = await hashSecret(password);
    const pinHash = pin ? await hashSecret(pin) : null;

    await withTenantDb(tenantId, async (client) => {
      const brQ = await client.query<{ id: string }>(
        `SELECT id FROM branches WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1`,
        [tenantId, branch]
      );
      const branchId = brQ.rows[0]?.id || null;

      await client.query(
        `INSERT INTO users (
           id, tenant_id, branch_id, branch_name, name, email, phone,
           password_hash, pin_hash, role, status, last_active
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'Active', 'Hajaanza bado')`,
        [id, tenantId, branchId, branch, name, email, phone, passwordHash, pinHash, role]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "STAFF_ADDED",
        details: `Mfanyakazi mpya ameongezwa: ${name} (${role}) - ${branch}`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json(
      {
        success: true,
        employee: {
          id,
          tenantId,
          name,
          email,
          phone,
          pin: pinHash ? "CONFIGURED" : undefined,
          role,
          branch,
          status: "Active" as const,
          lastActive: "Hajaanza bado",
        },
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kuhifadhi mfanyakazi." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const tenantId = session.effectiveTenantId;
    const targetId = String(body?.id || session.userId).trim();
    const canManageOthers = isRoleAllowed(session.role, ["OWNER", "MANAGER", "SUPER_ADMIN"]);

    if (targetId !== session.userId && !canManageOthers) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const newPassword = body?.password ? String(body.password) : "";
    const newPin = body?.pin !== undefined ? String(body.pin).trim() : "";

    if (newPassword && (newPassword.length < 8 || newPassword.length > 128)) {
      return NextResponse.json(
        { error: "Nenosiri linapaswa kuwa kati ya herufi 8 na 128." },
        { status: 400 }
      );
    }
    if (newPin && !/^\d{4}$/.test(newPin)) {
      return NextResponse.json(
        { error: "PIN lazima iwe tarakimu 4." },
        { status: 400 }
      );
    }

    const canActAsOwner = session.role === "OWNER" || session.isSuperAdmin;
    const passwordHashNext = newPassword ? await hashSecret(newPassword) : null;
    const pinHashNext = newPin ? await hashSecret(newPin) : null;

    let shouldRevokeSessions = false;
    let forbiddenOwnerProtection = false;

    await withTenantDb(tenantId, async (client) => {
      const targetQ = await client.query<{ id: string; role: string }>(
        `SELECT id, role FROM users WHERE id = $1 AND tenant_id = $2`,
        [targetId, tenantId]
      );
      const targetRow = targetQ.rows[0];
      if (!targetRow) return;

      // Prevent MANAGER from altering, suspending, or resetting credentials of an OWNER
      if (targetRow.role === "OWNER" && targetId !== session.userId && !canActAsOwner) {
        forbiddenOwnerProtection = true;
        return;
      }

      const updates: string[] = [];
      const vals: unknown[] = [];
      let idx = 1;

      if (body?.name !== undefined) {
        const cleanName = sanitizeText(body.name, 120);
        if (cleanName) {
          updates.push(`name = $${idx++}`);
          vals.push(cleanName);
        }
      }
      if (body?.phone !== undefined) {
        updates.push(`phone = $${idx++}`);
        vals.push(sanitizeText(body.phone, 40));
      }
      if (body?.avatar !== undefined) {
        const safeAvatar = body.avatar === "" ? null : safeImageUrl(body.avatar, tenantId);
        if (body.avatar !== "" && !safeAvatar) {
          throw new Error("INVALID_AVATAR");
        }
        updates.push(`avatar_url = $${idx++}`);
        vals.push(safeAvatar);
      }
      if (canManageOthers && body?.status !== undefined) {
        const nextStatus = body.status === "Suspended" ? "Suspended" : "Active";
        updates.push(`status = $${idx++}`);
        vals.push(nextStatus);
        if (nextStatus === "Suspended") shouldRevokeSessions = true;
      }
      if (canManageOthers && body?.role !== undefined) {
        const reqRole = String(body.role).toUpperCase();
        const allowedTargets = canActAsOwner
          ? ["OWNER", "MANAGER", "ACCOUNTANT", "CASHIER", "STOREKEEPER"]
          : ["MANAGER", "ACCOUNTANT", "CASHIER", "STOREKEEPER"];
        if (allowedTargets.includes(reqRole)) {
          updates.push(`role = $${idx++}`);
          vals.push(reqRole);
          shouldRevokeSessions = true;
        }
      }
      if (canManageOthers && body?.branch !== undefined) {
        updates.push(`branch_name = $${idx++}`);
        vals.push(sanitizeText(body.branch, 100));
      }
      if (passwordHashNext) {
        updates.push(`password_hash = $${idx++}`);
        vals.push(passwordHashNext);
        shouldRevokeSessions = true;
      }
      if (pinHashNext) {
        updates.push(`pin_hash = $${idx++}`);
        vals.push(pinHashNext);
        shouldRevokeSessions = true;
      }

      if (updates.length > 0) {
        vals.push(targetId, tenantId);
        await client.query(
          `UPDATE users SET ${updates.join(", ")} WHERE id = $${idx++} AND tenant_id = $${idx}`,
          vals
        );
      }

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "USER_PROFILE_UPDATED",
        details: `Taarifa za akaunti ${targetId} zimesasishwa`,
        ipAddress: getClientIp(req),
      });
    });

    if (forbiddenOwnerProtection) {
      return NextResponse.json(
        { error: "Huna ruhusa ya kubadilisha akaunti ya mmiliki wa biashara." },
        { status: 403 }
      );
    }

    if (shouldRevokeSessions) {
      await invalidateUserSessions(
        targetId,
        targetId === session.userId ? session.sessionId : undefined
      );
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kusasisha wasifu." },
      { status: 500 }
    );
  }
}
