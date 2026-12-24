import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import { getEatDateStr } from "@/lib/timezone";
import { safeNonNegativeNumber, sanitizeText } from "@/lib/validate";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const category = sanitizeText(body?.category || "Operesheni", 80) || "Operesheni";
    const title = sanitizeText(body?.title || body?.description || "Matumizi", 160);
    const description = body?.description ? sanitizeText(body.description, 400) : title;
    const paymentMethod = String(body?.paymentMethod || "CASH").toUpperCase().slice(0, 32);
    const amount = safeNonNegativeNumber(body?.amount, 0);
    const dateStr = String(body?.date || getEatDateStr(0)).slice(0, 10);
    const notes = body?.notes ? sanitizeText(body.notes, 500) : null;

    if (!title || amount <= 0) {
      return NextResponse.json(
        { error: "Maelezo na kiasi halisi (>0) cha matumizi vinahitajika." },
        { status: 400 }
      );
    }

    const tenantId = session.effectiveTenantId;
    const expId = `exp-${randomUUID().slice(0, 12)}`;

    const created = await withTenantDb(tenantId, async (client) => {
      let branchId = String(body?.branchId || session.branchId || "").trim();
      const bQ = await client.query<{ id: string }>(
        `SELECT id FROM branches WHERE tenant_id = $1 AND id = $2`,
        [tenantId, branchId]
      );
      if (bQ.rows.length === 0) {
        const main = await client.query<{ id: string }>(
          `SELECT id FROM branches WHERE tenant_id = $1 ORDER BY is_main DESC, created_at ASC LIMIT 1`,
          [tenantId]
        );
        branchId = main.rows[0]?.id || "";
      }

      await client.query(
        `INSERT INTO expenses (
           id, tenant_id, branch_id, category, title, description,
           payment_method, amount, date, recorded_by, notes
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10, $11)`,
        [
          expId,
          tenantId,
          branchId || null,
          category,
          title,
          description,
          paymentMethod,
          amount,
          dateStr,
          session.name,
          notes,
        ]
      );

      if (paymentMethod === "CASH" && branchId) {
        const regId = `${tenantId}:${branchId}:${dateStr}`;
        await client.query(
          `INSERT INTO cash_registers (id, tenant_id, branch_id, business_date, cash_expenses, is_open, opened_at)
           VALUES ($1, $2, $3, $4, $5, TRUE, $6)
           ON CONFLICT (id) DO UPDATE SET
             cash_expenses = cash_registers.cash_expenses + $5,
             updated_at = NOW()`,
          [regId, tenantId, branchId, dateStr, amount, `${dateStr} 08:00`]
        );
      }

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "EXPENSE_RECORDED",
        details: `${title} (${category}): TZS ${amount.toLocaleString()} [${paymentMethod}]`,
        ipAddress: getClientIp(req),
      });

      return {
        id: expId,
        tenantId,
        branchId,
        category,
        title,
        description,
        paymentMethod,
        amount,
        date: dateStr,
        recordedBy: session.name,
        notes: notes || undefined,
      };
    });

    return NextResponse.json({ success: true, expense: created }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kurekodi matumizi." },
      { status: 500 }
    );
  }
}
