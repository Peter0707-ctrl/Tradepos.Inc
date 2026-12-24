import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession } from "@/lib/auth";
import { fetchTenantObjectFromBucket } from "@/lib/s3";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ key: string[] }> }
) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { key: rawParts } = await context.params;
    if (!Array.isArray(rawParts) || rawParts.length < 4) {
      return NextResponse.json({ error: "Invalid media key" }, { status: 400 });
    }

    const cleanParts = rawParts.map((p) => p.replace(/[^a-zA-Z0-9._-]/g, ""));
    if (cleanParts.some((p) => !p || p === "." || p === ".." || p.includes(".."))) {
      return NextResponse.json({ error: "Invalid media key" }, { status: 400 });
    }

    // Object keys follow: tenants/<tenantId>/<folder>/<filename>
    if (cleanParts[0] !== "tenants") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const keyTenantId = cleanParts[1];
    if (!session.isSuperAdmin && session.effectiveTenantId !== keyTenantId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const objectKey = cleanParts.join("/");
    const obj = await fetchTenantObjectFromBucket(objectKey);
    if (!obj) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    return new NextResponse(Buffer.from(obj.body), {
      status: 200,
      headers: {
        "Content-Type": obj.contentType,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Content-Disposition": "inline",
      },
    });
  } catch {
    return NextResponse.json({ error: "Failed to load media" }, { status: 500 });
  }
}
