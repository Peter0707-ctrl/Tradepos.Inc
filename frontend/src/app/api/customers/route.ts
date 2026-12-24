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
    const name = sanitizeText(body?.name, 140);
    const phone = sanitizeText(body?.phone, 40);
    if (!name || !phone) {
      return NextResponse.json(
        { error: "Jina na namba ya simu ya mteja vinahitajika." },
        { status: 400 }
      );
    }

    const tenantId = session.effectiveTenantId;
    const id = `cust-${randomUUID().slice(0, 12)}`;
    const debtBalance = safeNonNegativeNumber(body?.debtBalance, 0);
    const totalSpent = safeNonNegativeNumber(body?.totalSpent, 0);

    await withTenantDb(tenantId, async (client) => {
      await client.query(
        `INSERT INTO customers (id, tenant_id, name, phone, email, address, total_spent, debt_balance, loyalty_points)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0)`,
        [
          id,
          tenantId,
          name,
          phone,
          body?.email ? String(body.email).trim() : null,
          body?.address ? String(body.address).trim() : null,
          totalSpent,
          debtBalance,
        ]
      );
      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "CUSTOMER_ADDED",
        details: `Mteja mpya ameongezwa: ${name} (${phone})`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json(
      {
        success: true,
        customer: {
          id,
          tenantId,
          name,
          phone,
          email: body?.email || undefined,
          address: body?.address || undefined,
          totalSpent,
          debtBalance,
          loyaltyPoints: 0,
        },
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kuhifadhi mteja." },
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

    const body = await req.json().catch(() => null);
    const customerId = String(body?.customerId || "").trim();
    const action = String(body?.action || "");
    const amount = safeNonNegativeNumber(body?.amount, 0);
    const paymentMethod = String(body?.paymentMethod || "CASH").toUpperCase().slice(0, 32);

    if (!customerId || amount <= 0) {
      return NextResponse.json({ error: "Taarifa za mteja au kiasi si sahihi." }, { status: 400 });
    }

    const tenantId = session.effectiveTenantId;
    const today = getEatDateStr(0);

    await withTenantDb(tenantId, async (client) => {
      if (action === "pay_debt") {
        await client.query(
          `UPDATE customers
           SET debt_balance = GREATEST(0, debt_balance - $1),
               total_spent = total_spent + $1
           WHERE id = $2 AND tenant_id = $3`,
          [amount, customerId, tenantId]
        );

        // Debt repayments go to cash_deposits (NOT cash_sales!)
        if (paymentMethod === "CASH") {
          let branchId = session.branchId;
          if (!branchId) {
            const br = await client.query<{ id: string }>(
              `SELECT id FROM branches WHERE tenant_id = $1 ORDER BY is_main DESC, created_at ASC LIMIT 1`,
              [tenantId]
            );
            branchId = br.rows[0]?.id || "";
          }
          if (branchId) {
            const regId = `${tenantId}:${branchId}:${today}`;
            await client.query(
              `INSERT INTO cash_registers (id, tenant_id, branch_id, business_date, cash_deposits, is_open, opened_at)
               VALUES ($1, $2, $3, $4, $5, TRUE, $6)
               ON CONFLICT (id) DO UPDATE SET
                 cash_deposits = cash_registers.cash_deposits + $5,
                 updated_at = NOW()`,
              [regId, tenantId, branchId, today, amount, `${today} 08:00`]
            );
          }
        }

        await recordAuditLog(client, {
          tenantId,
          userName: session.name,
          action: "DEBT_PAYMENT_RECEIVED",
          details: `Mteja ${customerId} amelipa deni la TZS ${amount.toLocaleString()} (${paymentMethod})`,
          ipAddress: getClientIp(req),
        });
      } else if (action === "add_debt") {
        await client.query(
          `UPDATE customers SET debt_balance = debt_balance + $1 WHERE id = $2 AND tenant_id = $3`,
          [amount, customerId, tenantId]
        );
        await recordAuditLog(client, {
          tenantId,
          userName: session.name,
          action: "DEBT_ADDED",
          details: `Deni jipya limeongezwa kwa mteja ${customerId}: TZS ${amount.toLocaleString()}`,
          ipAddress: getClientIp(req),
        });
      }
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kusasisha akaunti ya mteja." },
      { status: 500 }
    );
  }
}
