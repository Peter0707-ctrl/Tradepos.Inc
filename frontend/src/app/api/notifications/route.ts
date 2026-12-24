import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession } from "@/lib/auth";
import { withTenantDb } from "@/lib/db";

export async function PATCH(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const tenantId = session.effectiveTenantId;

    await withTenantDb(tenantId, async (client) => {
      if (body?.markAll) {
        await client.query(
          `UPDATE notifications SET read = TRUE WHERE tenant_id = $1`,
          [tenantId]
        );
      } else if (body?.id) {
        await client.query(
          `UPDATE notifications SET read = TRUE WHERE id = $1 AND tenant_id = $2`,
          [String(body.id), tenantId]
        );
      }
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Failed to update notifications" }, { status: 500 });
  }
}
