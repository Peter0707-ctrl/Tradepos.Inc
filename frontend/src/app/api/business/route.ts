import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import { safeNonNegativeNumber, sanitizeText } from "@/lib/validate";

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
          body?.name !== undefined ? sanitizeText(body.name, 150) : null,
          body?.businessType !== undefined ? sanitizeText(body.businessType, 80) : null,
          body?.location !== undefined ? sanitizeText(body.location, 150) : null,
          body?.currency !== undefined ? sanitizeText(body.currency, 16) : null,
          body?.taxRate !== undefined ? safeNonNegativeNumber(body.taxRate, 0, 100) : null,
          body?.phone !== undefined ? sanitizeText(body.phone, 40) : null,
          body?.email !== undefined ? sanitizeText(body.email, 160) : null,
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
