import { createHash, randomUUID } from "crypto";
import type { Request } from "express";
import type { PoolClient } from "pg";

export type SequencePrefix = "CREST" | "PO" | "TR";

export function formatFiscalNumber(prefix: SequencePrefix, year: number, seq: number): string {
  return `${prefix}-${year}-${String(Math.max(1, Math.floor(seq))).padStart(5, "0")}`;
}

export function getEatDateStr(offsetDays = 0): string {
  const target = new Date(Date.now() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Dar_es_Salaam",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(target);

  const year = parts.find((p) => p.type === "year")?.value || "2026";
  const month = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

export function safePositiveInt(value: unknown, fallback = 0, max = 1_000_000): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.floor(n));
}

export function sanitizeText(value: unknown, maxLen = 500): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLen);
}

export async function nextSequentialNumber(
  client: PoolClient,
  tenantId: string,
  prefix: SequencePrefix,
  businessDate?: string
): Promise<string> {
  const effectiveDate =
    businessDate && /^\d{4}-\d{2}-\d{2}$/.test(businessDate) ? businessDate : getEatDateStr(0);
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

  return formatFiscalNumber(prefix, year, Number(res.rows[0]?.last_value || 1));
}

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
  req: Request,
  body?: Record<string, unknown> | null
): string | null {
  const raw =
    req.header("idempotency-key") || (body?.idempotencyKey ? String(body.idempotencyKey) : "");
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

export async function recordAuditLog(
  client: PoolClient,
  params: { tenantId: string | null; userName: string; action: string; details: string; ipAddress?: string }
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (id, tenant_id, user_name, action, details, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      `aud-${randomUUID()}`,
      params.tenantId,
      params.userName.slice(0, 120),
      params.action.slice(0, 80),
      params.details.slice(0, 1000),
      (params.ipAddress || "internal").slice(0, 64),
    ]
  );
}
