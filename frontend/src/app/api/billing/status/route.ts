import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp } from "@/lib/auth";
import { withTenantDb } from "@/lib/db";
import {
  activateVerifiedSubscription,
  getPaymentGatewayConfig,
  queryGatewayTransactionStatus,
} from "@/lib/paymentGateway";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const tenantId = session.effectiveTenantId;
    const listOnly = req.nextUrl.searchParams.get("list") === "1";

    if (listOnly) {
      const payments = await withTenantDb(tenantId, async (client) => {
        const res = await client.query<{
          id: string;
          merchant_reference: string;
          plan_id: string;
          months: number;
          amount: number;
          payment_method: string;
          manual_reference: string | null;
          status: string;
          created_at: Date;
        }>(
          `SELECT id, merchant_reference, plan_id, months, amount, payment_method,
                  manual_reference, status, created_at
           FROM subscription_payments
           WHERE tenant_id = $1
           ORDER BY created_at DESC LIMIT 50`,
          [tenantId]
        );
        return res.rows.map((p) => ({
          id: p.id,
          invoice: p.merchant_reference,
          plan: p.plan_id,
          durationMonths: p.months,
          amount: Number(p.amount),
          paymentMethod: p.payment_method,
          manualReference: p.manual_reference || undefined,
          status: p.status,
          date: p.created_at instanceof Date ? p.created_at.toISOString().split("T")[0] : String(p.created_at),
        }));
      });
      return NextResponse.json({ success: true, payments });
    }

    const orderTrackingId = req.nextUrl.searchParams.get("orderTrackingId")?.trim();
    if (!orderTrackingId) {
      return NextResponse.json(
        { error: "Namba ya ufuatiliaji wa muamala haijawekwa." },
        { status: 400 }
      );
    }

    const paymentRow = await withTenantDb(tenantId, async (client) => {
      const res = await client.query<{
        id: string;
        amount: number;
        status: string;
        payment_method: string;
        gateway_confirmation_code: string | null;
      }>(
        `SELECT id, amount, status, payment_method, gateway_confirmation_code
         FROM subscription_payments
         WHERE order_tracking_id = $1 AND tenant_id = $2
         LIMIT 1`,
        [orderTrackingId, tenantId]
      );
      return res.rows[0] || null;
    });

    if (!paymentRow) {
      return NextResponse.json({ error: "Muamala haujapatikana." }, { status: 404 });
    }

    if (paymentRow.status === "COMPLETED") {
      return NextResponse.json({
        completed: true,
        status: "COMPLETED",
        paymentMethod: "Approved Payment Channel",
        confirmationCode: paymentRow.gateway_confirmation_code || orderTrackingId,
        amount: Number(paymentRow.amount),
      });
    }

    const gatewayCfg = getPaymentGatewayConfig();
    if (!gatewayCfg) {
      return NextResponse.json({
        completed: false,
        status: paymentRow.status,
      });
    }

    const gwStatus = await queryGatewayTransactionStatus(gatewayCfg, orderTrackingId);
    const isCompleted =
      gwStatus.statusCode === 1 && gwStatus.amount >= Number(paymentRow.amount);

    if (isCompleted) {
      await withTenantDb(tenantId, async (client) => {
        await activateVerifiedSubscription(client, {
          paymentId: paymentRow.id,
          confirmationCode: gwStatus.confirmationCode || orderTrackingId,
          gatewayStatusCode: gwStatus.statusCode,
          paymentMethodLabel: "Approved Payment Channel",
          ipAddress: getClientIp(req),
        });
      });
    }

    return NextResponse.json({
      completed: isCompleted,
      status: isCompleted ? "COMPLETED" : gwStatus.statusDescription,
      paymentMethod: "Approved Payment Channel",
      confirmationCode: gwStatus.confirmationCode || orderTrackingId,
      amount: Number(paymentRow.amount),
    });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kuhakiki hali ya malipo kwa sasa." },
      { status: 500 }
    );
  }
}
