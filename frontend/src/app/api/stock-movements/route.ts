import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import { safeNonNegativeNumber, safePositiveInt, sanitizeText } from "@/lib/validate";

const STOCK_ROLES = ["OWNER", "MANAGER", "STOREKEEPER", "ACCOUNTANT", "SUPER_ADMIN"] as const;

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, [...STOCK_ROLES])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const productId = String(body?.productId || "").trim();
    const type = body?.type === "OUT" ? "OUT" : "IN";
    const quantity = safePositiveInt(body?.quantity, 0, 1_000_000);
    const reason = sanitizeText(body?.reason || "ADJUSTMENT", 80) || "ADJUSTMENT";
    const notes = body?.notes ? sanitizeText(body.notes, 500) : null;

    if (!productId || quantity <= 0) {
      return NextResponse.json(
        { error: "Bidhaa na idadi sahihi (>0) zinahitajika." },
        { status: 400 }
      );
    }

    const tenantId = session.effectiveTenantId;
    const result = await withTenantDb(tenantId, async (client) => {
      const prodRes = await client.query<{
        id: string;
        branch_id: string | null;
        name: string;
        buying_price: number;
        stock_quantity: number;
      }>(
        `SELECT id, branch_id, name, buying_price, stock_quantity
         FROM products WHERE id = $1 AND tenant_id = $2 AND COALESCE(is_deleted, FALSE) = FALSE
         FOR UPDATE`,
        [productId, tenantId]
      );

      const prod = prodRes.rows[0];
      if (!prod) {
        return { error: "Bidhaa haikupatikana.", status: 404 as const };
      }

      const newQty = type === "IN" ? prod.stock_quantity + quantity : prod.stock_quantity - quantity;
      if (newQty < 0) {
        return {
          error: `Stoo haitoshi (${prod.stock_quantity} zilizopo, unatoa ${quantity}).`,
          status: 400 as const,
        };
      }

      await client.query(`UPDATE products SET stock_quantity = $1 WHERE id = $2 AND tenant_id = $3`, [
        newQty,
        prod.id,
        tenantId,
      ]);

      const unitCost =
        body?.unitCost !== undefined
          ? safeNonNegativeNumber(body.unitCost, Number(prod.buying_price || 0))
          : Number(prod.buying_price || 0);
      const totalValue = quantity * unitCost;
      const movId = `mov-${randomUUID().slice(0, 12)}`;

      await client.query(
        `INSERT INTO stock_movements (
           id, tenant_id, branch_id, product_id, product_name, type, quantity,
           reason, unit_cost, total_value, recorded_by, notes
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          movId,
          tenantId,
          prod.branch_id || session.branchId || null,
          prod.id,
          prod.name,
          type,
          quantity,
          reason,
          unitCost,
          totalValue,
          session.name,
          notes,
        ]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: type === "IN" ? "STOCK_ADDED" : "STOCK_REMOVED",
        details: `${prod.name}: ${type === "IN" ? "+" : "-"}${quantity} (${reason})`,
        ipAddress: getClientIp(req),
      });

      return { id: movId, newStockQuantity: newQty, status: 200 as const };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true, ...result });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kurekodi mzunguko wa stoo." },
      { status: 500 }
    );
  }
}
