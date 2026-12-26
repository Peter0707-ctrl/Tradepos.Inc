import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession } from "@/lib/auth";
import { checkDatabaseHealth, isDatabaseConfigured } from "@/lib/db";
import { getPaymentGatewayConfig } from "@/lib/paymentGateway";
import { isS3Configured } from "@/lib/s3";
import { resolveSecret } from "@/lib/secretVault";
import { isTurnstileEnforced } from "@/lib/turnstile";

export const dynamic = "force-dynamic";

async function probeInternalEndpoint(url: string | undefined, headers?: Record<string, string>): Promise<boolean> {
  const clean = url?.trim().replace(/\/+$/, "");
  if (!clean) return false;
  try {
    const res = await fetch(clean, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(3_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest) {
  const session = await getAuthenticatedSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.role !== "SUPER_ADMIN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const configured = isDatabaseConfigured();
  const backendUrl = process.env.BACKEND_API_URL?.trim().replace(/\/+$/, "");
  const aiUrl = process.env.AI_SERVICE_URL?.trim().replace(/\/+$/, "");
  const serviceSecret = resolveSecret("INTERNAL_SERVICE_SECRET");

  const [db, backendHealthy, aiHealthy] = await Promise.all([
    checkDatabaseHealth(),
    probeInternalEndpoint(backendUrl ? `${backendUrl}/health` : undefined, serviceSecret ? { "X-Service-Token": serviceSecret } : undefined),
    probeInternalEndpoint(aiUrl ? `${aiUrl}/health` : undefined),
  ]);

  const degraded = configured && !db.connected;

  return NextResponse.json(
    {
      status: degraded ? "degraded" : "ok",
      dbConnected: db.connected,
      latencyMs: db.latencyMs,
      schemaRevision: db.schemaRevision,
      objectStorageConfigured: isS3Configured(),
      paymentGatewayConfigured: getPaymentGatewayConfig() !== null,
      turnstileEnforced: isTurnstileEnforced(),
      backendServiceConfigured: Boolean(backendUrl),
      backendServiceHealthy: backendHealthy,
      aiServiceConfigured: Boolean(aiUrl),
      aiServiceHealthy: aiHealthy,
      timestamp: new Date().toISOString(),
    },
    { status: degraded ? 503 : 200 }
  );
}
