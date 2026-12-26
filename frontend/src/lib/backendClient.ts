import type { AuthenticatedSession } from "./auth";
import { resolveSecret } from "./secretVault";

export function isBackendServiceConfigured(): boolean {
  const url = process.env.BACKEND_API_URL?.trim();
  const secret = resolveSecret("INTERNAL_SERVICE_SECRET");
  return Boolean(url && secret && (url.startsWith("http://") || url.startsWith("https://")));
}

export async function forwardToBackendService(params: {
  path: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  session: AuthenticatedSession;
  clientIp: string;
  body?: unknown;
  idempotencyKey?: string | null;
}): Promise<{ delegated: true; status: number; data: Record<string, unknown> } | { delegated: false }> {
  const baseUrl = process.env.BACKEND_API_URL?.trim().replace(/\/+$/, "");
  const secret = resolveSecret("INTERNAL_SERVICE_SECRET");
  if (!baseUrl || !secret || !params.session.effectiveTenantId) {
    return { delegated: false };
  }

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Service-Token": secret,
      "X-Tenant-Id": params.session.effectiveTenantId,
      "X-User-Id": params.session.userId,
      "X-User-Name": params.session.name,
      "X-User-Role": params.session.role,
      "X-Client-Ip": params.clientIp,
    };
    if (params.idempotencyKey) {
      headers["Idempotency-Key"] = params.idempotencyKey;
    }

    const res = await fetch(`${baseUrl}${params.path}`, {
      method: params.method,
      headers,
      signal: AbortSignal.timeout(10_000),
      ...(params.body !== undefined ? { body: JSON.stringify(params.body) } : {}),
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      delegated: true,
      status: res.status,
      data,
    };
  } catch {
    return { delegated: false };
  }
}
