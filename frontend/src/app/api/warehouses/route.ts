import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import { safeNonNegativeInt, safeNonNegativeNumber, sanitizeText } from "@/lib/validate";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, ["OWNER", "MANAGER", "STOREKEEPER", "SUPER_ADMIN"])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const name = sanitizeText(body?.name, 120);
    const location = sanitizeText(body?.location, 150);
    const manager = sanitizeText(body?.manager || session.name, 120) || session.name;
    const stockValue = safeNonNegativeNumber(body?.stockValue, 0);
    const totalItems = safeNonNegativeInt(body?.totalItems, 0);

    if (!name) {
      return NextResponse.json({ error: "Jina la ghala linahitajika." }, { status: 400 });
    }

    const tenantId = session.effectiveTenantId;
    const id = `wh-${randomUUID().slice(0, 12)}`;

    await withTenantDb(tenantId, async (client) => {
      await client.query(
        `INSERT INTO warehouses (id, tenant_id, name, location, stock_value, total_items, manager)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, tenantId, name, location, stockValue, totalItems, manager]
      );
      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "WAREHOUSE_ADDED",
        details: `Ghala jipya limeongezwa: ${name} (${location})`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json(
      {
        success: true,
        warehouse: { id, tenantId, name, location, stockValue, totalItems, manager },
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ error: "Imeshindikana kuhifadhi ghala." }, { status: 500 });
  }
}
