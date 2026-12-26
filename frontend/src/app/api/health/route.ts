import { NextResponse } from "next/server";
import { checkDatabaseHealth, isDatabaseConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ status: "ok" });
  }

  const db = await checkDatabaseHealth();
  if (!db.connected) {
    return NextResponse.json({ status: "degraded" }, { status: 503 });
  }

  return NextResponse.json({ status: "ok" });
}
