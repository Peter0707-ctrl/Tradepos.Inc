import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession } from "@/lib/auth";
import { isS3Configured, uploadTenantImageToBucket } from "@/lib/s3";
import { withTenantDb } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit";
import { getClientIp } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Ruhusa imekataliwa." }, { status: 401 });
    }

    if (!isS3Configured()) {
      return NextResponse.json(
        { error: "Hifadhi ya picha haiko tayari kwa sasa." },
        { status: 503 }
      );
    }

    const formData = await req.formData();
    const file = formData.get("file");
    const target = String(formData.get("target") || "avatar");
    const targetUserId = String(formData.get("userId") || session.userId);

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Tafadhali chagua faili la picha." }, { status: 400 });
    }

    if (file.size > 2 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Ukubwa wa picha usizidi 2MB." },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const folder = target === "product" ? "products" : target === "logo" ? "logos" : "avatars";
    const uploaded = await uploadTenantImageToBucket({
      tenantId: session.effectiveTenantId,
      folder,
      buffer,
    });

    if (folder === "avatars" && !session.isSuperAdmin) {
      const canEditOther = session.role === "OWNER" || session.role === "MANAGER";
      const safeUserId = canEditOther ? targetUserId : session.userId;

      await withTenantDb(session.effectiveTenantId, async (client) => {
        await client.query(
          `UPDATE users SET avatar_url = $1 WHERE id = $2 AND tenant_id = $3`,
          [uploaded.url, safeUserId, session.effectiveTenantId]
        );
        await recordAuditLog(client, {
          tenantId: session.effectiveTenantId,
          userName: session.name,
          action: "AVATAR_UPDATED",
          details: `Picha ya wasifu imepakiwa salama kwa mtumiaji ${safeUserId}`,
          ipAddress: getClientIp(req),
        });
      });
    }

    return NextResponse.json({
      success: true,
      url: uploaded.url,
      key: uploaded.key,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Imeshindikana kupakia picha.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
