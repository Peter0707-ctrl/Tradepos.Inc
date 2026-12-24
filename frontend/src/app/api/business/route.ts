import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";

export async function PATCH(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, ["OWNER", "MANAGER", "SUPER_ADMIN"])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const tenantId = session.effectiveTenantId;

    await withTenantDb(tenantId, async (client) => {
      await client.query(
        `UPDATE businesses SET
           name = COALESCE($1, name),
           business_type = COALESCE($2, business_type),
           location = COALESCE($3, location),
           currency = COALESCE($4, currency),
           tax_rate = COALESCE($5, tax_rate),
           phone = COALESCE($6, phone),
           email = COALESCE($7, email),
           updated_at = NOW()
         WHERE id = $8`,
        [
          body?.name !== undefined ? String(body.name).trim() : null,
          body?.businessType !== undefined ? String(body.businessType).trim() : null,
          body?.location !== undefined ? String(body.location).trim() : null,
          body?.currency !== undefined ? String(body.currency).trim() : null,
          body?.taxRate !== undefined ? Math.min(100, Math.max(0, Number(body.taxRate) || 0)) : null,
          body?.phone !== undefined ? String(body.phone).trim() : null,
          body?.email !== undefined ? String(body.email).trim() : null,
          tenantId,
        ]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "BUSINESS_SETTINGS_UPDATED",
        details: `Mipangilio ya biashara imesasishwa na ${session.name}`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kusasisha taarifa za biashara." },
      { status: 500 }
    );
  }
}
