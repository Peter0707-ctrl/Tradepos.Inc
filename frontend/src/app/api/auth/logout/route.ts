import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, destroyServerSession } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    await destroyServerSession(req);
  } catch {
    // Proceed cleanly to clear cookie
  }
  const res = NextResponse.json({ success: true });
  clearSessionCookie(res, req);
  return res;
}
