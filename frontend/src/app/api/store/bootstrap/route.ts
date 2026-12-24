import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession } from "@/lib/auth";
import { withTenantDb } from "@/lib/db";
import { loadTenantBootstrapData } from "@/lib/storeData";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!session.effectiveTenantId) {
      return NextResponse.json({
        authenticated: true,
        isSuperAdmin: session.isSuperAdmin,
        isImpersonating: false,
        data: null,
      });
    }

    const branchId = req.nextUrl.searchParams.get("branchId") || session.branchId || undefined;
    const businessDate = req.nextUrl.searchParams.get("date") || undefined;

    const payload = await withTenantDb(session.effectiveTenantId, async (client) => {
      return loadTenantBootstrapData(client, {
        tenantId: session.effectiveTenantId!,
        role: session.role,
        branchId,
        businessDate,
      });
    });

    if (!payload) {
      return NextResponse.json({ error: "Business not found" }, { status: 404 });
    }

    return NextResponse.json({
      authenticated: true,
      isSuperAdmin: session.isSuperAdmin,
      isImpersonating: Boolean(session.impersonatingTenantId),
      user: {
        id: session.userId,
        name: session.name,
        email: session.email,
        phone: session.phone,
        role: session.role,
        businessId: payload.business.id,
        branchId: session.branchId || payload.branches[0]?.id || "",
        avatar: session.avatar,
      },
      data: payload,
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to load workspace data" },
      { status: 500 }
    );
  }
}
