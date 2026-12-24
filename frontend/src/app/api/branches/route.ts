import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";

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
    const name = String(body?.name || "").trim();
    const location = String(body?.location || "").trim();
    const phone = String(body?.phone || "").trim();
    const isMain = Boolean(body?.isMain);

    if (!name) {
      return NextResponse.json({ error: "Jina la tawi linahitajika." }, { status: 400 });
    }

    const tenantId = session.effectiveTenantId;
    const id = `br-${randomUUID().slice(0, 12)}`;

    await withTenantDb(tenantId, async (client) => {
      await client.query(
        `INSERT INTO branches (id, tenant_id, name, location, is_main, phone)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, tenantId, name, location, isMain, phone]
      );
      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "BRANCH_ADDED",
        details: `Tawi jipya limeongezwa: ${name} (${location})`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json(
      { success: true, branch: { id, name, location, isMain, phone } },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ error: "Imeshindikana kuhifadhi tawi." }, { status: 500 });
  }
}
