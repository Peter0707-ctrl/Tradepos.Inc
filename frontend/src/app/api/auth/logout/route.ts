import { NextRequest, NextResponse } from "next/server";
import {
  clearSessionCookie,
  destroyServerSession,
  getAuthenticatedSession,
  invalidateUserSessions,
} from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (body?.allDevices) {
      const session = await getAuthenticatedSession(req);
      if (session) {
        await invalidateUserSessions(session.userId);
      }
    }
    await destroyServerSession(req);
  } catch {
    // Proceed cleanly to clear cookie
  }
  const res = NextResponse.json({ success: true });
  clearSessionCookie(res, req);
  return res;
}
