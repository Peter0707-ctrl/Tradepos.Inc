import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import { getEatDateStr } from "@/lib/timezone";
import { safeNonNegativeNumber } from "@/lib/validate";

export async function PATCH(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const tenantId = session.effectiveTenantId;
    const businessDate = String(body?.businessDate || getEatDateStr(0));

    const updated = await withTenantDb(tenantId, async (client) => {
      let branchId = String(body?.branchId || session.branchId || "").trim();
      if (!branchId) {
        const br = await client.query<{ id: string }>(
          `SELECT id FROM branches WHERE tenant_id = $1 ORDER BY is_main DESC, created_at ASC LIMIT 1`,
          [tenantId]
        );
        branchId = br.rows[0]?.id || "br-01";
      }

      const regId = `${tenantId}:${branchId}:${businessDate}`;
      const existing = await client.query<{
        opening_balance: number;
        cash_sales: number;
        cash_expenses: number;
        cash_deposits: number;
        cash_withdrawals: number;
        actual_cash: number;
        is_open: boolean;
        opened_at: string | null;
      }>(
        `SELECT opening_balance, cash_sales, cash_expenses, cash_deposits, cash_withdrawals,
                actual_cash, is_open, opened_at
         FROM cash_registers WHERE id = $1 AND tenant_id = $2`,
        [regId, tenantId]
      );

      const cur = existing.rows[0] || {
        opening_balance: 0,
        cash_sales: 0,
        cash_expenses: 0,
        cash_deposits: 0,
        cash_withdrawals: 0,
        actual_cash: 0,
        is_open: true,
        opened_at: `${businessDate} 08:00`,
      };

      const canEditLedgerCore = isRoleAllowed(session.role, [
        "OWNER",
        "MANAGER",
        "ACCOUNTANT",
        "SUPER_ADMIN",
      ]);

      const next = {
        openingBalance:
          body?.openingBalance !== undefined && (canEditLedgerCore || !existing.rows[0])
            ? safeNonNegativeNumber(body.openingBalance, Number(cur.opening_balance))
            : Number(cur.opening_balance),
        cashSales:
          body?.cashSales !== undefined && canEditLedgerCore
            ? safeNonNegativeNumber(body.cashSales, Number(cur.cash_sales))
            : Number(cur.cash_sales),
        cashExpenses:
          body?.cashExpenses !== undefined && canEditLedgerCore
            ? safeNonNegativeNumber(body.cashExpenses, Number(cur.cash_expenses))
            : Number(cur.cash_expenses),
        cashDeposits:
          body?.cashDeposits !== undefined
            ? safeNonNegativeNumber(body.cashDeposits, Number(cur.cash_deposits))
            : Number(cur.cash_deposits),
        cashWithdrawals:
          body?.cashWithdrawals !== undefined
            ? safeNonNegativeNumber(body.cashWithdrawals, Number(cur.cash_withdrawals))
            : Number(cur.cash_withdrawals),
        actualCash:
          body?.actualCash !== undefined
            ? safeNonNegativeNumber(body.actualCash, Number(cur.actual_cash))
            : Number(cur.actual_cash),
        isOpen: body?.isOpen !== undefined ? Boolean(body.isOpen) : Boolean(cur.is_open),
        openedAt: body?.openedAt !== undefined ? String(body.openedAt).slice(0, 64) : cur.opened_at || `${businessDate} 08:00`,
      };

      await client.query(
        `INSERT INTO cash_registers (
           id, tenant_id, branch_id, business_date, opening_balance, cash_sales,
           cash_expenses, cash_deposits, cash_withdrawals, actual_cash, is_open, opened_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
         ON CONFLICT (id) DO UPDATE SET
           opening_balance = $5,
           cash_sales = $6,
           cash_expenses = $7,
           cash_deposits = $8,
           cash_withdrawals = $9,
           actual_cash = $10,
           is_open = $11,
           opened_at = $12,
           updated_at = NOW()`,
        [
          regId,
          tenantId,
          branchId,
          businessDate,
          next.openingBalance,
          next.cashSales,
          next.cashExpenses,
          next.cashDeposits,
          next.cashWithdrawals,
          next.actualCash,
          next.isOpen,
          next.openedAt,
        ]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "CASH_REGISTER_UPDATED",
        details: `Droo ya fedha (${businessDate}) imesasishwa: Opening TZS ${next.openingBalance.toLocaleString()}, Actual TZS ${next.actualCash.toLocaleString()}`,
        ipAddress: getClientIp(req),
      });

      return next;
    });

    return NextResponse.json({ success: true, cashRegister: updated });
  } catch {
    return NextResponse.json({ error: "Imeshindikana kusasisha droo ya fedha." }, { status: 500 });
  }
}
