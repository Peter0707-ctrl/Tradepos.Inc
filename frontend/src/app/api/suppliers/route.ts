import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";

const SUPPLIER_ROLES = ["OWNER", "MANAGER", "ACCOUNTANT", "STOREKEEPER", "SUPER_ADMIN"] as const;

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, [...SUPPLIER_ROLES])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const name = String(body?.name || "").trim();
    const phone = String(body?.phone || "").trim();
    if (!name || !phone) {
      return NextResponse.json(
        { error: "Jina na simu ya msambazaji vinahitajika." },
        { status: 400 }
      );
    }

    const tenantId = session.effectiveTenantId;
    const id = `sup-${randomUUID().slice(0, 12)}`;

    await withTenantDb(tenantId, async (client) => {
      await client.query(
        `INSERT INTO suppliers (id, tenant_id, name, phone, email, address, total_purchased, amount_owed)
         VALUES ($1, $2, $3, $4, $5, $6, 0, 0)`,
        [
          id,
          tenantId,
          name,
          phone,
          body?.email ? String(body.email).trim() : null,
          body?.address ? String(body.address).trim() : null,
        ]
      );
      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "SUPPLIER_ADDED",
        details: `Msambazaji mpya ameongezwa: ${name} (${phone})`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json(
      {
        success: true,
        supplier: {
          id,
          tenantId,
          name,
          phone,
          email: body?.email || undefined,
          address: body?.address || undefined,
          totalPurchased: 0,
          amountOwed: 0,
        },
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kuhifadhi msambazaji." },
      { status: 500 }
    );
  }
}
