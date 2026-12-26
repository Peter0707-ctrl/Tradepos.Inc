import { NextRequest, NextResponse } from "next/server";
import { getClientIp } from "@/lib/auth";
import { isDatabaseConfigured, withSystemDb } from "@/lib/db";
import {
  activateVerifiedSubscription,
  getAuthoritativeAppUrl,
  getPaymentGatewayConfig,
  queryGatewayTransactionStatus,
} from "@/lib/paymentGateway";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const appUrl = getAuthoritativeAppUrl();
  const trackingId = req.nextUrl.searchParams.get("OrderTrackingId")?.trim() || "";
  const merchantRef = req.nextUrl.searchParams.get("OrderMerchantReference")?.trim() || "";

  let finalState = "pending";

  try {
    if (trackingId && isDatabaseConfigured()) {
      const gatewayCfg = getPaymentGatewayConfig();
      if (gatewayCfg) {
        const known = await withSystemDb(async (client) => {
          const payQ = await client.query<{ id: string; amount: number; status: string }>(
            `SELECT id, amount, status FROM subscription_payments
             WHERE order_tracking_id = $1 OR ($2 <> '' AND merchant_reference = $2)
             LIMIT 1`,
            [trackingId, merchantRef]
          );
          return payQ.rows[0] || null;
        });

        if (known?.status === "COMPLETED") {
          finalState = "completed";
        } else if (known) {
          const gwStatus = await queryGatewayTransactionStatus(gatewayCfg, trackingId);
          await withSystemDb(async (client) => {
            const payQ = await client.query<{ id: string; amount: number; status: string }>(
              `SELECT id, amount, status FROM subscription_payments
               WHERE id = $1 LIMIT 1 FOR UPDATE`,
              [known.id]
            );
            const row = payQ.rows[0];
            if (row && row.status !== "COMPLETED" && gwStatus.statusCode === 1 && gwStatus.amount >= Number(row.amount)) {
              await activateVerifiedSubscription(client, {
                paymentId: row.id,
                confirmationCode: gwStatus.confirmationCode || trackingId,
                gatewayStatusCode: gwStatus.statusCode,
                paymentMethodLabel: "Approved Payment Channel",
                ipAddress: getClientIp(req),
              });
              finalState = "completed";
            } else if (row?.status === "COMPLETED") {
              finalState = "completed";
            } else if (gwStatus.statusCode === 2 || gwStatus.statusCode === 3) {
              finalState = "failed";
            }
          });
        }
      }
    }
  } catch {
    finalState = "pending";
  }

  return NextResponse.redirect(
    `${appUrl}/?module=subscription&paymentStatus=${encodeURIComponent(finalState)}`
  );
}
