import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession } from "@/lib/auth";
import { checkDatabaseHealth, isDatabaseConfigured } from "@/lib/db";
import { getPaymentGatewayConfig } from "@/lib/paymentGateway";
import { isS3Configured } from "@/lib/s3";
import { isTurnstileEnforced } from "@/lib/turnstile";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await getAuthenticatedSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.role !== "SUPER_ADMIN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const configured = isDatabaseConfigured();
  const db = await checkDatabaseHealth();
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
      timestamp: new Date().toISOString(),
    },
    { status: degraded ? 503 : 200 }
  );
}
