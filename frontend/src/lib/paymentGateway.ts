import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { recordAuditLog } from "./audit";
import { resolveSecret } from "./secretVault";

export interface GatewayConfig {
  consumerKey: string;
  consumerSecret: string;
  ipnId: string;
  baseUrl: string;
}

export function getPaymentGatewayConfig(): GatewayConfig | null {
  const consumerKey = resolveSecret("PESAPAL_CONSUMER_KEY");
  const consumerSecret = resolveSecret("PESAPAL_CONSUMER_SECRET");
  const ipnId = resolveSecret("PESAPAL_IPN_ID");
  const envMode = (process.env.PESAPAL_ENV || "").trim().toLowerCase();
  const defaultBase =
    envMode === "sandbox" ? "https://cybqa.pesapal.com/v3" : "https://pay.pesapal.com/v3";
  const baseUrl = (process.env.PESAPAL_BASE_URL?.trim() || defaultBase).replace(/\/+$/, "");

  if (!consumerKey || !consumerSecret || !ipnId) {
    return null;
  }

  return { consumerKey, consumerSecret, ipnId, baseUrl };
}

export function getAuthoritativeAppUrl(): string {
  const envUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://crestpos.business";
  return envUrl.replace(/\/+$/, "");
}

export async function fetchGatewayToken(cfg: GatewayConfig): Promise<string> {
  const res = await fetch(`${cfg.baseUrl}/api/Auth/RequestToken`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      consumer_key: cfg.consumerKey,
      consumer_secret: cfg.consumerSecret,
    }),
  });

  const data = (await res.json()) as { token?: string; error?: { message?: string } };
  if (!res.ok || !data.token) {
    throw new Error("Payment authorization unavailable");
  }
  return data.token;
}

export async function queryGatewayTransactionStatus(
  cfg: GatewayConfig,
  orderTrackingId: string
): Promise<{
  statusCode: number;
  statusDescription: string;
  amount: number;
  paymentMethod: string;
  confirmationCode: string;
}> {
  const token = await fetchGatewayToken(cfg);
  const res = await fetch(
    `${cfg.baseUrl}/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(
      orderTrackingId
    )}`,
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
    }
  );

  const data = (await res.json()) as {
    status_code?: number;
    payment_status_description?: string;
    amount?: number;
    payment_method?: string;
    confirmation_code?: string;
  };

  if (!res.ok) {
    throw new Error("Status verification failed");
  }

  return {
    statusCode: Number(data.status_code ?? 0),
    statusDescription: String(data.payment_status_description || "PENDING"),
    amount: Number(data.amount ?? 0),
    paymentMethod: String(data.payment_method || "Mobile Money"),
    confirmationCode: String(data.confirmation_code || ""),
  };
}

export async function activateVerifiedSubscription(
  client: PoolClient,
  params: {
    paymentId: string;
    confirmationCode: string;
    gatewayStatusCode: number;
    paymentMethodLabel: string;
    ipAddress: string;
  }
): Promise<{ activated: boolean; tenantId?: string }> {
  const pQ = await client.query<{
    id: string;
    tenant_id: string;
    plan_id: string;
    months: number;
    amount: number;
    merchant_reference: string;
    status: string;
  }>(
    `SELECT id, tenant_id, plan_id, months, amount, merchant_reference, status
     FROM subscription_payments WHERE id = $1 FOR UPDATE`,
    [params.paymentId]
  );

  const row = pQ.rows[0];
  if (!row) return { activated: false };
  if (row.status === "COMPLETED") return { activated: true, tenantId: row.tenant_id };

  await client.query(
    `UPDATE subscription_payments
     SET status = 'COMPLETED',
         gateway_status_code = $1,
         gateway_confirmation_code = $2,
         payment_method = $3,
         verified_at = NOW()
     WHERE id = $4`,
    [params.gatewayStatusCode, params.confirmationCode, params.paymentMethodLabel, row.id]
  );

  await client.query(
    `UPDATE businesses
     SET subscription_plan = $1,
         subscription_status = 'ACTIVE',
         subscription_expiry = (GREATEST(COALESCE(subscription_expiry, CURRENT_DATE), CURRENT_DATE) + ($2 || ' months')::interval)::date,
         updated_at = NOW()
     WHERE id = $3`,
    [row.plan_id, String(row.months), row.tenant_id]
  );

  // Use neutral customer-facing copy without exposing third-party payment vendors
  await client.query(
    `INSERT INTO notifications (id, tenant_id, title, message, type, read, action_url)
     VALUES ($1, $2, 'Malipo ya Leseni Yamethibitishwa', $3, 'PAYMENT', FALSE, 'subscription')`,
    [
      `ntf-${randomUUID()}`,
      row.tenant_id,
      `Kifurushi chako cha ${row.plan_id} (${row.months} mwezi/miezi) kimehuishwa kikamilifu. Namba ya kumbukumbu: ${params.confirmationCode || row.merchant_reference}.`,
    ]
  );

  await recordAuditLog(client, {
    tenantId: row.tenant_id,
    userName: "Billing Verification",
    action: "SUBSCRIPTION_RENEWED",
    details: `INV-${row.merchant_reference}: Kifurushi ${row.plan_id} (${row.months}m) - TZS ${Number(row.amount).toLocaleString()} [Approved Payment Channel]`,
    ipAddress: params.ipAddress,
  });

  return { activated: true, tenantId: row.tenant_id };
}
