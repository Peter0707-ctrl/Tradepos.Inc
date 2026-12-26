import { NextRequest, NextResponse } from "next/server";
import { getClientIp } from "@/lib/auth";
import { isDatabaseConfigured, withSystemDb } from "@/lib/db";
import { captureServerException } from "@/lib/observability";
import {
  activateVerifiedSubscription,
  getPaymentGatewayConfig,
  queryGatewayTransactionStatus,
} from "@/lib/paymentGateway";

async function processIpnNotification(
  req: NextRequest,
  orderTrackingId: string,
  orderMerchantReference: string
) {
  if (!orderTrackingId || !isDatabaseConfigured()) {
    return NextResponse.json({ status: 200, message: "Ignored" });
  }

  const gatewayCfg = getPaymentGatewayConfig();
  if (!gatewayCfg) {
    return NextResponse.json({ status: 200, message: "Not configured" });
  }

  // Check local pending transaction FIRST to prevent unauthenticated outbound gateway DoS
  const paymentRow = await withSystemDb(async (client) => {
    const payQ = await client.query<{ id: string; amount: number; status: string }>(
      `SELECT id, amount, status FROM subscription_payments
       WHERE order_tracking_id = $1
          OR ($2 <> '' AND merchant_reference = $2)
       LIMIT 1`,
      [orderTrackingId, orderMerchantReference]
    );
    return payQ.rows[0] || null;
  });

  if (!paymentRow || paymentRow.status === "COMPLETED") {
    return NextResponse.json({
      orderNotificationType: "IPNCHANGE",
      orderTrackingId,
      orderMerchantReference,
      status: 200,
    });
  }

  // Always verify status directly with upstream gateway — never trust incoming payload alone
  const gwStatus = await queryGatewayTransactionStatus(gatewayCfg, orderTrackingId);

  await withSystemDb(async (client) => {
    const payQ = await client.query<{ id: string; amount: number; status: string }>(
      `SELECT id, amount, status FROM subscription_payments
       WHERE id = $1 LIMIT 1 FOR UPDATE`,
      [paymentRow.id]
    );

    const row = payQ.rows[0];
    if (!row || row.status === "COMPLETED") return;

    if (gwStatus.statusCode === 1 && gwStatus.amount >= Number(row.amount)) {
      await activateVerifiedSubscription(client, {
        paymentId: row.id,
        confirmationCode: gwStatus.confirmationCode || orderTrackingId,
        gatewayStatusCode: gwStatus.statusCode,
        paymentMethodLabel: "Approved Payment Channel",
        ipAddress: getClientIp(req),
      });
    } else if (gwStatus.statusCode === 2 || gwStatus.statusCode === 3) {
      await client.query(
        `UPDATE subscription_payments
         SET status = 'FAILED', gateway_status_code = $1
         WHERE id = $2 AND status <> 'COMPLETED'`,
        [gwStatus.statusCode, row.id]
      );
    }
  });

  return NextResponse.json({
    orderNotificationType: "IPNCHANGE",
    orderTrackingId,
    orderMerchantReference,
    status: 200,
  });
}

export async function GET(req: NextRequest) {
  try {
    const trackingId = req.nextUrl.searchParams.get("OrderTrackingId")?.trim() || "";
    const merchantRef = req.nextUrl.searchParams.get("OrderMerchantReference")?.trim() || "";
    return await processIpnNotification(req, trackingId, merchantRef);
  } catch (err: unknown) {
    await captureServerException(err, { route: "/api/billing/ipn" });
    return NextResponse.json({ status: 500 }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      OrderTrackingId?: string;
      OrderMerchantReference?: string;
    };
    const trackingId = String(body.OrderTrackingId || "").trim();
    const merchantRef = String(body.OrderMerchantReference || "").trim();
    return await processIpnNotification(req, trackingId, merchantRef);
  } catch (err: unknown) {
    await captureServerException(err, { route: "/api/billing/ipn" });
    return NextResponse.json({ status: 500 }, { status: 500 });
  }
}
