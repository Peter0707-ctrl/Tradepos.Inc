import { createHash } from "crypto";
import type { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { getEatDateStr } from "./timezone";
import { safeNonNegativeNumber } from "./validate";

export type SequencePrefix = "CREST" | "PO" | "TR";

export function formatFiscalNumber(prefix: SequencePrefix, year: number, seq: number): string {
  return `${prefix}-${year}-${String(Math.max(1, Math.floor(seq))).padStart(5, "0")}`;
}

/**
 * Generates an atomic, monotonic, tenant-scoped sequential number inside an active DB transaction.
 */
export async function nextSequentialNumber(
  client: PoolClient,
  tenantId: string,
  prefix: SequencePrefix,
  businessDate?: string
): Promise<string> {
  const effectiveDate =
    businessDate && /^\d{4}-\d{2}-\d{2}$/.test(businessDate)
      ? businessDate
      : getEatDateStr(0);
  const year = Number(effectiveDate.slice(0, 4)) || new Date().getUTCFullYear();
  const seqKey = `${prefix}-${year}`;

  const res = await client.query<{ last_value: number | string }>(
    `INSERT INTO tenant_sequences (tenant_id, seq_key, last_value, updated_at)
     VALUES ($1, $2, 1, NOW())
     ON CONFLICT (tenant_id, seq_key) DO UPDATE SET
       last_value = tenant_sequences.last_value + 1,
       updated_at = NOW()
     RETURNING last_value`,
    [tenantId, seqKey]
  );

  const nextVal = Number(res.rows[0]?.last_value || 1);
  return formatFiscalNumber(prefix, year, nextVal);
}

/** Deterministic SHA-256 fingerprint of JSON payloads for idempotency mismatch detection. */
export function hashIdempotencyPayload(payload: unknown): string {
  const canonicalize = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(canonicalize);
    if (val && typeof val === "object") {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(val as Record<string, unknown>).sort()) {
        if (k === "idempotencyKey") continue;
        sorted[k] = canonicalize((val as Record<string, unknown>)[k]);
      }
      return sorted;
    }
    return val;
  };
  return createHash("sha256").update(JSON.stringify(canonicalize(payload))).digest("hex");
}

export function extractIdempotencyKey(
  req: NextRequest,
  body?: Record<string, unknown> | null
): string | null {
  const raw = req.headers.get("idempotency-key") || (body?.idempotencyKey ? String(body.idempotencyKey) : "");
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9:_-]/g, "").slice(0, 128);
  return cleaned.length >= 8 ? cleaned : null;
}

export async function lookupIdempotencyRecord(
  client: PoolClient,
  tenantId: string,
  idempotencyKey: string,
  routeKey: string,
  requestHash: string
): Promise<
  | { hit: false }
  | { hit: true; conflict: boolean; statusCode: number; responseJson: Record<string, unknown> }
> {
  const res = await client.query<{
    route_key: string;
    request_hash: string;
    status_code: number;
    response_json: Record<string, unknown>;
  }>(
    `SELECT route_key, request_hash, status_code, response_json
     FROM idempotency_keys
     WHERE tenant_id = $1 AND idempotency_key = $2 AND expires_at > NOW()
     LIMIT 1`,
    [tenantId, idempotencyKey]
  );
  const row = res.rows[0];
  if (!row) return { hit: false };

  if (row.route_key !== routeKey || row.request_hash !== requestHash) {
    return {
      hit: true,
      conflict: true,
      statusCode: 409,
      responseJson: { error: "Idempotency-Key tayari imetumika kwa ombi tofauti." },
    };
  }

  return {
    hit: true,
    conflict: false,
    statusCode: Number(row.status_code || 200),
    responseJson: row.response_json || {},
  };
}

export async function saveIdempotencyRecord(
  client: PoolClient,
  params: {
    tenantId: string;
    idempotencyKey: string;
    routeKey: string;
    requestHash: string;
    statusCode: number;
    responseJson: Record<string, unknown>;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO idempotency_keys (
       tenant_id, idempotency_key, route_key, request_hash, status_code, response_json
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
    [
      params.tenantId,
      params.idempotencyKey,
      params.routeKey,
      params.requestHash,
      params.statusCode,
      JSON.stringify(params.responseJson),
    ]
  );
}

/** Authoritative tax & discount calculation helper shared across UI and APIs. */
export function computeTaxBreakdown(
  subtotalInput: number,
  discountInput: number,
  taxRatePercentInput: number,
  applyTax: boolean
): {
  subtotal: number;
  discount: number;
  taxableAmount: number;
  taxRate: number;
  tax: number;
  total: number;
} {
  const subtotal = safeNonNegativeNumber(subtotalInput, 0);
  const discount = Math.min(subtotal, safeNonNegativeNumber(discountInput, 0));
  const taxableAmount = Math.max(0, subtotal - discount);
  const taxRate = Math.min(100, safeNonNegativeNumber(taxRatePercentInput, 0));
  const tax = applyTax && taxRate > 0 ? Math.round((taxableAmount * taxRate) / 100) : 0;
  const total = Math.max(0, taxableAmount + tax);
  return { subtotal, discount, taxableAmount, taxRate, tax, total };
}
