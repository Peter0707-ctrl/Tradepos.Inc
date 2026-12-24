import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import { buildEatIsoTimestamp, getEatDateStr } from "@/lib/timezone";
import { safeNonNegativeInt, safeNonNegativeNumber, sanitizeText } from "@/lib/validate";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const tenantId = session.effectiveTenantId;
    const id = `rep-${randomUUID().slice(0, 12)}`;
    const reportDate = String(body?.date || getEatDateStr(0)).slice(0, 10);
    const submittedAt = buildEatIsoTimestamp(reportDate);
    const branchName = sanitizeText(body?.branchName || "Main Branch", 100) || "Main Branch";
    const actualCashCounted = safeNonNegativeNumber(body?.actualCashCounted, 0);
    const expectedCash = safeNonNegativeNumber(body?.expectedCash, 0);
    const varianceRaw = body?.variance !== undefined ? Number(body.variance) : actualCashCounted - expectedCash;
    const variance = Number.isFinite(varianceRaw) ? varianceRaw : actualCashCounted - expectedCash;

    await withTenantDb(tenantId, async (client) => {
      await client.query(
        `INSERT INTO daily_shift_reports (
           id, tenant_id, branch_name, submitted_by, staff_role, submitted_at, report_date,
           total_sales, cash_sales, mobile_sales, credit_sales, total_expenses,
           expected_cash, actual_cash_counted, variance, total_units_sold,
           sold_items_json, daily_expenses_json, remaining_stock_summary_json,
           notes, status
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7,
           $8, $9, $10, $11, $12,
           $13, $14, $15, $16,
           $17::jsonb, $18::jsonb, $19::jsonb,
           $20, 'PENDING_REVIEW'
         )`,
        [
          id,
          tenantId,
          branchName,
          sanitizeText(body?.submittedBy || session.name, 120),
          sanitizeText(body?.staffRole || session.role, 32),
          submittedAt,
          reportDate,
          safeNonNegativeNumber(body?.totalSales, 0),
          safeNonNegativeNumber(body?.cashSales, 0),
          safeNonNegativeNumber(body?.mobileSales, 0),
          safeNonNegativeNumber(body?.creditSales, 0),
          safeNonNegativeNumber(body?.totalExpenses, 0),
          expectedCash,
          actualCashCounted,
          variance,
          safeNonNegativeInt(body?.totalUnitsSold, 0),
          JSON.stringify(Array.isArray(body?.soldItems) ? body.soldItems.slice(0, 500) : []),
          JSON.stringify(Array.isArray(body?.dailyExpenses) ? body.dailyExpenses.slice(0, 500) : []),
          JSON.stringify(body?.remainingStockSummary || {}),
          body?.notes ? sanitizeText(body.notes, 1000) : null,
        ]
      );

      await client.query(
        `INSERT INTO notifications (id, tenant_id, title, message, type, read, action_url)
         VALUES ($1, $2, $3, $4, 'SYSTEM', FALSE, 'daily_reports')`,
        [
          `ntf-${randomUUID()}`,
          tenantId,
          "Ripoti ya Kufunga Siku Imetumwa",
          `${session.name} amewasilisha ripoti ya tarehe ${reportDate}. Jumla ya Mauzo: TZS ${(Number(body?.totalSales) || 0).toLocaleString()}`,
        ]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "DAY_CLOSED_AND_REPORTED",
        details: `Ripoti ya siku (${reportDate}) imewasilishwa kutoka ${branchName}`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json({ success: true, reportId: id }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kutuma ripoti ya siku." },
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
    if (!isRoleAllowed(session.role, ["OWNER", "MANAGER", "SUPER_ADMIN"])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const reportId = String(body?.reportId || "").trim();
    if (!reportId) {
      return NextResponse.json({ error: "Report ID required" }, { status: 400 });
    }

    const tenantId = session.effectiveTenantId;
    const approvedAt = buildEatIsoTimestamp();

    await withTenantDb(tenantId, async (client) => {
      await client.query(
        `UPDATE daily_shift_reports
         SET status = 'APPROVED', approved_by = $1, approved_at = $2
         WHERE id = $3 AND tenant_id = $4`,
        [session.name, approvedAt, reportId, tenantId]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "DAILY_REPORT_APPROVED",
        details: `Ripoti ya siku ${reportId} imehakikiwa na kuidhinishwa na ${session.name}`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json({ success: true, approvedAt });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kuidhinisha ripoti." },
      { status: 500 }
    );
  }
}
