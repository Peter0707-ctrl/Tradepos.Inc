import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import {
  fetchGatewayToken,
  getAuthoritativeAppUrl,
  getPaymentGatewayConfig,
} from "@/lib/paymentGateway";
import { captureServerException } from "@/lib/observability";
import { calculateAuthoritativeSubscriptionAmount } from "@/lib/pricing";
import { checkWindowRateLimit } from "@/lib/rateLimit";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, ["OWNER", "MANAGER", "ACCOUNTANT", "SUPER_ADMIN"])) {
      return NextResponse.json(
        { error: "Huna ruhusa ya kufanya malipo ya leseni." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    const tenantId = session.effectiveTenantId;
    const clientIp = getClientIp(req);

    const checkoutLimit = await checkWindowRateLimit(
      `checkout:${session.userId}:${clientIp}`,
      20,
      300
    );
    if (checkoutLimit.blocked) {
      return NextResponse.json(
        { error: "Umetuma maombi mengi ya malipo kwa muda mfupi. Tafadhali subiri kidogo." },
        {
          status: 429,
          headers: { "Retry-After": String(checkoutLimit.retryAfterSeconds) },
        }
      );
    }

    // Compute authoritative amount strictly on the server (never trust client amount!)
    const priced = calculateAuthoritativeSubscriptionAmount(
      body?.plan,
      body?.durationMonths,
      body?.customDetails
    );

    const customerPhone = String(body?.customerPhone || session.phone || "").trim();
    const customerEmail = String(body?.customerEmail || session.email || "").trim();
    const customerName = String(body?.customerName || session.name || "Merchant").trim();
    const mode = String(body?.mode || "online");

    // Manual Lipa Namba claim -> stored as PENDING_VERIFICATION (never auto-activates!)
    if (mode === "lipa_namba_manual") {
      const refCode = String(body?.manualReference || "").trim().toUpperCase();
      if (refCode.length < 6 || !/^[A-Z0-9-]+$/.test(refCode)) {
        return NextResponse.json(
          { error: "Tafadhali weka namba sahihi ya kumbukumbu ya muamala (herufi/namba >= 6)." },
          { status: 400 }
        );
      }

      const paymentId = `pay-${randomUUID().slice(0, 12)}`;
      const merchantRef = `CREST-LIPA-${Date.now()}`;

      await withTenantDb(tenantId, async (client) => {
        await client.query(
          `INSERT INTO subscription_payments (
             id, tenant_id, user_id, merchant_reference, plan_id, billing_cycle, months,
             amount, currency, payment_method, manual_reference, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'TZS', 'LIPA_NAMBA_MANUAL', $9, 'PENDING_VERIFICATION')`,
          [
            paymentId,
            tenantId,
            session.userId,
            merchantRef,
            priced.plan,
            priced.months === 12 ? "ANNUAL" : priced.months === 6 ? "SEMI_ANNUAL" : "MONTHLY",
            priced.months,
            priced.amount,
            refCode,
          ]
        );

        await client.query(
          `INSERT INTO support_tickets (
             id, ticket_number, tenant_id, tenant_name, reported_by, contact_phone,
             title, description, category, priority, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'SUBSCRIPTION', 'HIGH', 'OPEN')`,
          [
            `tkt-${randomUUID()}`,
            `PAY-${Math.floor(100000 + Math.random() * 900000)}`,
            tenantId,
            customerName,
            session.name,
            customerPhone,
            `Uhakiki wa Malipo ya Lipa Namba (${refCode})`,
            `Mteja ameomba uhakiki wa muamala ${refCode} wa TZS ${priced.amount.toLocaleString()} kwa kifurushi cha ${priced.plan} (${priced.months} miezi).`,
          ]
        );

        await client.query(
          `INSERT INTO notifications (id, tenant_id, title, message, type, read, action_url)
           VALUES ($1, $2, 'Ombi la Uhakiki wa Malipo Limepokelewa', $3, 'PAYMENT', FALSE, 'subscription')`,
          [
            `ntf-${randomUUID()}`,
            tenantId,
            `Kumbukumbu ${refCode} imewasilishwa kwa uhakiki wa timu ya fedha. Leseni itawashwa mara tu muamala utakapothibitishwa.`,
          ]
        );

        await recordAuditLog(client, {
          tenantId,
          userName: session.name,
          action: "SUBSCRIPTION_PAYMENT_SUBMITTED",
          details: `Ombi la uhakiki wa malipo ${refCode} (TZS ${priced.amount.toLocaleString()}, ${priced.plan}) limepokelewa`,
          ipAddress: clientIp,
        });
      });

      return NextResponse.json({
        success: true,
        pendingVerification: true,
        amount: priced.amount,
        merchantReference: merchantRef,
        message:
          "Kumbukumbu ya malipo imewasilishwa kwa uhakiki. Leseni itawashwa mara tu malipo yakithibitishwa.",
      });
    }

    // Online checkout via approved server payment gateway
    const gatewayCfg = getPaymentGatewayConfig();
    if (!gatewayCfg) {
      return NextResponse.json(
        {
          error:
            "Njia ya malipo ya moja kwa moja inakamilishwa. Tafadhali tumia chaguo la Lipa Namba au wasiliana na support@crestpos.business.",
        },
        { status: 503 }
      );
    }

    const appUrl = getAuthoritativeAppUrl();
    const merchantRef = `CREST-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const paymentId = `pay-${randomUUID().slice(0, 12)}`;

    const token = await fetchGatewayToken(gatewayCfg);
    const nameParts = customerName.split(" ");
    const firstName = nameParts[0] || "Merchant";
    const lastName = nameParts.slice(1).join(" ") || "Owner";

    const orderPayload = {
      id: merchantRef,
      currency: "TZS",
      amount: priced.amount,
      description: `CrestPOS ${priced.plan} Subscription (${priced.months} Month${priced.months > 1 ? "s" : ""})`,
      callback_url: `${appUrl}/api/billing/callback`,
      notification_id: gatewayCfg.ipnId,
      billing_address: {
        email_address: customerEmail || "support@crestpos.business",
        phone_number: customerPhone,
        country_code: "TZ",
        first_name: firstName,
        last_name: lastName,
      },
    };

    const orderRes = await fetch(`${gatewayCfg.baseUrl}/api/Transactions/SubmitOrderRequest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(orderPayload),
    });

    const orderData = (await orderRes.json()) as {
      order_tracking_id?: string;
      redirect_url?: string;
    };

    if (!orderRes.ok || !orderData.order_tracking_id) {
      return NextResponse.json(
        {
          error:
            "Imeshindikana kuanzisha muamala wa malipo kwa sasa. Tafadhali jaribu tena au tumia Lipa Namba.",
        },
        { status: 502 }
      );
    }

    await withTenantDb(tenantId, async (client) => {
      await client.query(
        `INSERT INTO subscription_payments (
           id, tenant_id, user_id, order_tracking_id, merchant_reference, plan_id,
           billing_cycle, months, amount, currency, payment_method, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'TZS', 'APPROVED_CHANNEL', 'PENDING')`,
        [
          paymentId,
          tenantId,
          session.userId,
          orderData.order_tracking_id,
          merchantRef,
          priced.plan,
          priced.months === 12 ? "ANNUAL" : priced.months === 6 ? "SEMI_ANNUAL" : "MONTHLY",
          priced.months,
          priced.amount,
        ]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "CHECKOUT_INITIATED",
        details: `Malipo mapya yameanzishwa (${merchantRef}): ${priced.plan} TZS ${priced.amount.toLocaleString()}`,
        ipAddress: clientIp,
      });
    });

    return NextResponse.json({
      success: true,
      orderTrackingId: orderData.order_tracking_id,
      merchantReference: merchantRef,
      amount: priced.amount,
      redirectUrl: orderData.redirect_url,
    });
  } catch (err: unknown) {
    await captureServerException(err, { route: "/api/billing/checkout" });
    return NextResponse.json(
      {
        error:
          "Hitilafu ya kuanzisha malipo imetokea. Tafadhali jaribu tena baadae.",
      },
      { status: 500 }
    );
  }
}
