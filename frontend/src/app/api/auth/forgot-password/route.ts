import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { checkPersistentRateLimit, getClientIp, recordPersistentFailedAttempt } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { isDatabaseConfigured, withSystemDb } from "@/lib/db";
import { verifyTurnstileToken } from "@/lib/turnstile";
import { sanitizeText } from "@/lib/validate";

export async function POST(req: NextRequest) {
  try {
    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: "Huduma haipatikani kwa sasa. Tafadhali jaribu tena baadaye." },
        { status: 503 }
      );
    }

    const clientIp = getClientIp(req);
    const rateKey = `forgot:${clientIp}`;
    const limit = await checkPersistentRateLimit(rateKey);
    if (limit.blocked) {
      return NextResponse.json(
        { error: "Maombi mengi mno. Tafadhali subiri dakika chache kabla ya kujaribu tena." },
        { status: 429 }
      );
    }
    await recordPersistentFailedAttempt(rateKey, 5, 15);

    const body = await req.json().catch(() => null);
    const turnstileOk = await verifyTurnstileToken({
      token: body?.turnstileToken ?? body?.["cf-turnstile-response"],
      expectedAction: "forgot_password",
      remoteIp: clientIp,
    });
    if (!turnstileOk) {
      return NextResponse.json(
        { error: "Uthibitisho wa usalama (bot check) haukukamilika. Tafadhali jaribu tena." },
        { status: 403 }
      );
    }

    const identifier = sanitizeText(body?.email || body?.identifier, 160).toLowerCase();
    const note = sanitizeText(body?.reason || "Ombi la kubadilisha nenosiri", 500);

    if (!identifier || identifier.length < 4) {
      return NextResponse.json(
        { error: "Tafadhali weka barua pepe au namba sahihi ya simu." },
        { status: 400 }
      );
    }

    const acctRateKey = `forgot:id:${identifier.slice(0, 64)}`;
    const acctLimit = await checkPersistentRateLimit(acctRateKey);
    if (acctLimit.blocked) {
      return NextResponse.json({
        success: true,
        message:
          "Ikiwa akaunti ipo kwenye mfumo, ombi lako limepokelewa na tiketi ya msaada imefunguliwa.",
      });
    }
    await recordPersistentFailedAttempt(acctRateKey, 3, 30);

    await withSystemDb(async (client) => {
      const userRes = await client.query<{
        id: string;
        tenant_id: string;
        name: string;
        phone: string;
        email: string;
        biz_name: string;
      }>(
        `SELECT u.id, u.tenant_id, u.name, u.phone, u.email, b.name AS biz_name
         FROM users u
         JOIN businesses b ON b.id = u.tenant_id
         WHERE LOWER(u.email) = $1 OR u.phone = $2
         LIMIT 1`,
        [identifier, identifier]
      );

      const user = userRes.rows[0];
      if (!user) return;

      const ticketNum = `RST-${Math.floor(100000 + Math.random() * 900000)}`;
      await client.query(
        `INSERT INTO support_tickets (
           id, ticket_number, tenant_id, tenant_name, reported_by, contact_phone,
           title, description, category, priority, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'LOGIN_PASSWORD', 'HIGH', 'OPEN')`,
        [
          `tkt-${randomUUID()}`,
          ticketNum,
          user.tenant_id,
          user.biz_name,
          user.name,
          user.phone,
          "Ombi la Kurejesha Nenosiri (Password Reset)",
          `Mtumiaji ${user.name} (${user.email}) ameomba msaada wa kurejesha nenosiri. Maelezo: ${note}`,
        ]
      );

      await client.query(
        `INSERT INTO notifications (id, tenant_id, title, message, type, read)
         VALUES ($1, $2, $3, $4, 'SYSTEM', FALSE)`,
        [
          `ntf-${randomUUID()}`,
          user.tenant_id,
          "Ombi la Nenosiri Limepokelewa",
          `Tiketi ${ticketNum} imefunguliwa kwa ajili ya ${user.name}. Msimamizi wa biashara au dawati la msaada atashughulikia ombi hili.`,
        ]
      );

      await recordAuditLog(client, {
        tenantId: user.tenant_id,
        userName: user.name,
        action: "PASSWORD_RESET_REQUESTED",
        details: `Ombi la kurejesha nenosiri limetumwa (${ticketNum})`,
        ipAddress: clientIp,
      });
    });

    // Generic message prevents user/email enumeration
    return NextResponse.json({
      success: true,
      message:
        "Ikiwa akaunti ipo kwenye mfumo, ombi lako limepokelewa na tiketi ya msaada imefunguliwa.",
    });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kutuma ombi kwa sasa." },
      { status: 500 }
    );
  }
}
