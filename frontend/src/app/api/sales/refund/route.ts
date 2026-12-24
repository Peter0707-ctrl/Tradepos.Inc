import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import { getEatDateStr } from "@/lib/timezone";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, ["OWNER", "MANAGER", "ACCOUNTANT", "SUPER_ADMIN"])) {
      return NextResponse.json(
        { error: "Huna ruhusa ya kurejesha mauzo (Refund)." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    const saleId = String(body?.saleId || "").trim();
    if (!saleId) {
      return NextResponse.json({ error: "Sale ID inahitajika." }, { status: 400 });
    }

    const tenantId = session.effectiveTenantId;
    const businessDate = getEatDateStr(0);

    const res = await withTenantDb(tenantId, async (client) => {
      const saleQ = await client.query<{
        id: string;
        branch_id: string | null;
        sale_number: string;
        paid_amount: number;
        balance: number;
        payment_method: string;
        customer_id: string | null;
        status: string;
      }>(
        `SELECT id, branch_id, sale_number, paid_amount, balance, payment_method, customer_id, status
         FROM sales WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [saleId, tenantId]
      );

      const sale = saleQ.rows[0];
      if (!sale) {
        return { error: "Risiti haikupatikana.", status: 404 as const };
      }
      if (sale.status === "REFUNDED") {
        return { error: "Risiti hii tayari ilisharejeshwa.", status: 409 as const };
      }

      await client.query(
        `UPDATE sales SET status = 'REFUNDED' WHERE id = $1 AND tenant_id = $2`,
        [saleId, tenantId]
      );

      // Restore inventory & log stock movements
      const itemsQ = await client.query<{
        product_id: string;
        product_name: string;
        quantity: number;
        price: number;
      }>(
        `SELECT product_id, product_name, quantity, price FROM sale_items WHERE sale_id = $1 AND tenant_id = $2`,
        [saleId, tenantId]
      );

      for (const item of itemsQ.rows) {
        await client.query(
          `UPDATE products SET stock_quantity = stock_quantity + $1 WHERE id = $2 AND tenant_id = $3`,
          [item.quantity, item.product_id, tenantId]
        );
        await client.query(
          `INSERT INTO stock_movements (
             id, tenant_id, branch_id, product_id, product_name, type, quantity,
             reason, unit_cost, total_value, recorded_by, notes
           ) VALUES ($1, $2, $3, $4, $5, 'IN', $6, 'CUSTOMER_REFUND', $7, $8, $9, $10)`,
          [
            `mov-${randomUUID().slice(0, 12)}`,
            tenantId,
            sale.branch_id,
            item.product_id,
            item.product_name || "Product",
            item.quantity,
            item.price,
            item.quantity * item.price,
            session.name,
            `Marejesho ya risiti ${sale.sale_number}`,
          ]
        );
      }

      // Reverse customer totals & debt balance if linked
      if (sale.customer_id) {
        await client.query(
          `UPDATE customers
           SET total_spent = GREATEST(0, total_spent - $1),
               debt_balance = GREATEST(0, debt_balance - $2)
           WHERE id = $3 AND tenant_id = $4`,
          [sale.paid_amount, sale.balance, sale.customer_id, tenantId]
        );
      }

      // Reverse CASH register if sale was paid in CASH
      if (sale.payment_method === "CASH" && sale.paid_amount > 0 && sale.branch_id) {
        const regId = `${tenantId}:${sale.branch_id}:${businessDate}`;
        await client.query(
          `UPDATE cash_registers
           SET cash_sales = GREATEST(0, cash_sales - $1), updated_at = NOW()
           WHERE id = $2 AND tenant_id = $3`,
          [sale.paid_amount, regId, tenantId]
        );
      }

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "SALE_REFUNDED",
        details: `Marejesho ya mauzo ${sale.sale_number}: stoo imerudishwa na akaunti kusawazishwa.`,
        ipAddress: getClientIp(req),
      });

      return { status: 200 as const };
    });

    if ("error" in res) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kufanya marejesho ya mauzo." },
      { status: 500 }
    );
  }
}
