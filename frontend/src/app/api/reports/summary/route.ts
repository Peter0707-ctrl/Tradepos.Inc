import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { forwardToBackendService } from "@/lib/backendClient";
import { withTenantDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, ["OWNER", "MANAGER", "ACCOUNTANT", "SUPER_ADMIN"])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const branchId = req.nextUrl.searchParams.get("branchId")?.trim() || "";
    const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : "";

    const backendResp = await forwardToBackendService({
      path: `/api/v1/reports/fiscal-summary${qs}`,
      method: "GET",
      session,
      clientIp: getClientIp(req),
    });
    if (backendResp.delegated) {
      return NextResponse.json(backendResp.data, { status: backendResp.status });
    }

    const tenantId = session.effectiveTenantId;
    const summary = await withTenantDb(tenantId, async (client) => {
      const salesAgg = await client.query<{
        sales_count: number;
        gross_revenue: number;
        subtotal_amount: number;
        tax_collected: number;
        discount_total: number;
        cash_collected: number;
      }>(
        `SELECT
           COUNT(*)::int AS sales_count,
           COALESCE(SUM(total), 0)::float8 AS gross_revenue,
           COALESCE(SUM(subtotal), 0)::float8 AS subtotal_amount,
           COALESCE(SUM(tax), 0)::float8 AS tax_collected,
           COALESCE(SUM(discount), 0)::float8 AS discount_total,
           COALESCE(SUM(paid_amount) FILTER (WHERE payment_method = 'CASH'), 0)::float8 AS cash_collected
         FROM sales
         WHERE tenant_id = $1
           AND status <> 'REFUNDED'
           AND ($2 = '' OR branch_id = $2)`,
        [tenantId, branchId]
      );

      const expAgg = await client.query<{ expenses_total: number }>(
        `SELECT COALESCE(SUM(amount), 0)::float8 AS expenses_total
         FROM expenses
         WHERE tenant_id = $1 AND ($2 = '' OR branch_id = $2)`,
        [tenantId, branchId]
      );

      const stockAgg = await client.query<{ sku_count: number; total_units: number; stock_value: number }>(
        `SELECT
           COUNT(*)::int AS sku_count,
           COALESCE(SUM(stock_quantity), 0)::int AS total_units,
           COALESCE(SUM(stock_quantity * buying_price), 0)::float8 AS stock_value
         FROM products
         WHERE tenant_id = $1
           AND COALESCE(is_deleted, FALSE) = FALSE
           AND ($2 = '' OR branch_id = $2)`,
        [tenantId, branchId]
      );

      const s = salesAgg.rows[0];
      const e = expAgg.rows[0];
      const p = stockAgg.rows[0];
      return {
        branchScope: branchId || "ALL",
        salesCount: Number(s?.sales_count || 0),
        grossRevenue: Number(s?.gross_revenue || 0),
        subtotalAmount: Number(s?.subtotal_amount || 0),
        taxCollected: Number(s?.tax_collected || 0),
        discountTotal: Number(s?.discount_total || 0),
        cashCollected: Number(s?.cash_collected || 0),
        expensesTotal: Number(e?.expenses_total || 0),
        skuCount: Number(p?.sku_count || 0),
        totalStockUnits: Number(p?.total_units || 0),
        inventoryCostValue: Number(p?.stock_value || 0),
      };
    });

    return NextResponse.json({ success: true, summary });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kupakua muhtasari wa ripoti." },
      { status: 500 }
    );
  }
}
