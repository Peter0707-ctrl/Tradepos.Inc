import { NextResponse } from "next/server";
import { checkDatabaseHealth, isDatabaseConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const configured = isDatabaseConfigured();
  const db = await checkDatabaseHealth();

  if (configured && !db.connected) {
    return NextResponse.json(
      {
        status: "degraded",
        db: false,
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }

  return NextResponse.json({
    status: "ok",
    db: db.connected,
    latencyMs: db.latencyMs,
    timestamp: new Date().toISOString(),
  });
}
