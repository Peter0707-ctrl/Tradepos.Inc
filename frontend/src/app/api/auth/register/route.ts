import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  attachSessionCookie,
  createServerSession,
  getClientIp,
  hashSecret,
} from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { isDatabaseConfigured, withSystemDb } from "@/lib/db";
import { normalizePlan } from "@/lib/pricing";
import { checkWindowRateLimit } from "@/lib/rateLimit";
import { getEatDateStr } from "@/lib/timezone";
import { verifyTurnstileToken } from "@/lib/turnstile";
import { sanitizeText } from "@/lib/validate";

export async function POST(req: NextRequest) {
  try {
    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: "Huduma ya usajili haipatikani kwa sasa." },
        { status: 503 }
      );
    }

    const clientIp = getClientIp(req);
    const rateKey = `register:${clientIp}`;
    const limit = await checkWindowRateLimit(rateKey, 5, 15 * 60);
    if (limit.blocked) {
      return NextResponse.json(
        { error: "Maombi mengi ya usajili. Tafadhali subiri dakika chache." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }

    const body = await req.json().catch(() => null);
    const turnstileOk = await verifyTurnstileToken({
      token: body?.turnstileToken ?? body?.["cf-turnstile-response"],
      expectedAction: "signup",
      remoteIp: clientIp,
    });
    if (!turnstileOk) {
      return NextResponse.json(
        { error: "Uthibitisho wa usalama (bot check) haukukamilika. Tafadhali jaribu tena." },
        { status: 403 }
      );
    }

    const ownerName = sanitizeText(body?.owner?.name, 120);
    const ownerEmail = sanitizeText(body?.owner?.email, 160).toLowerCase();
    const ownerPhone = sanitizeText(body?.owner?.phone, 40);
    const ownerPassword = String(body?.owner?.password || "");
    const ownerPin = String(body?.owner?.pin || "").trim();

    const bizName = sanitizeText(body?.business?.name, 150);
    const bizType = sanitizeText(body?.business?.type || "Retail Shop", 80) || "Retail Shop";
    const bizLocation = sanitizeText(body?.business?.location || "Dar es Salaam", 150) || "Dar es Salaam";
    const plan = normalizePlan(body?.plan || "STARTER");

    if (!ownerName || !ownerEmail || !ownerPassword || !bizName) {
      return NextResponse.json(
        { error: "Tafadhali jaza taarifa zote muhimu (Jina, Barua pepe, Nenosiri, Jina la Biashara)." },
        { status: 400 }
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
      return NextResponse.json(
        { error: "Tafadhali weka anwani sahihi ya barua pepe." },
        { status: 400 }
      );
    }

    if (ownerPassword.length < 8 || ownerPassword.length > 128) {
      return NextResponse.json(
        { error: "Nenosiri linapaswa kuwa kati ya herufi 8 na 128." },
        { status: 400 }
      );
    }

    if (ownerPin && !/^\d{4}$/.test(ownerPin)) {
      return NextResponse.json(
        { error: "PIN ya haraka lazima iwe tarakimu 4 za namba." },
        { status: 400 }
      );
    }

    const bizId = `biz-${randomUUID().slice(0, 12)}`;
    const branchId = `br-${randomUUID().slice(0, 12)}`;
    const userId = `usr-${randomUUID().slice(0, 12)}`;
    const warehouseId = `wh-${randomUUID().slice(0, 12)}`;
    const regId = `${bizId}:${branchId}:${getEatDateStr(0)}`;

    const passwordHash = await hashSecret(ownerPassword);
    const pinHash = ownerPin ? await hashSecret(ownerPin) : null;
    const todayDate = getEatDateStr(0);

    const created = await withSystemDb(async (client) => {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [ownerEmail]
      );
      if (existing.rows.length > 0) {
        return { duplicate: true as const };
      }

      // Subscription starts strictly as PENDING until verified payment is completed
      await client.query(
        `INSERT INTO businesses (
           id, name, business_type, location, currency, tax_rate, phone, email,
           subscription_plan, subscription_status, subscription_expiry
         ) VALUES ($1, $2, $3, $4, 'TZS', 18.00, $5, $6, $7, 'PENDING', $8)`,
        [bizId, bizName, bizType, bizLocation, ownerPhone, ownerEmail, plan, todayDate]
      );

      await client.query(
        `INSERT INTO branches (id, tenant_id, name, location, is_main, phone)
         VALUES ($1, $2, 'Main Branch', $3, TRUE, $4)`,
        [branchId, bizId, bizLocation, ownerPhone]
      );

      await client.query(
        `INSERT INTO warehouses (id, tenant_id, name, location, stock_value, total_items, manager)
         VALUES ($1, $2, 'Main Store Warehouse', $3, 0, 0, $4)`,
        [warehouseId, bizId, bizLocation, ownerName]
      );

      await client.query(
        `INSERT INTO cash_registers (
           id, tenant_id, branch_id, business_date, opening_balance, cash_sales,
           cash_expenses, cash_deposits, cash_withdrawals, actual_cash, is_open, opened_at
         ) VALUES ($1, $2, $3, $4, 0, 0, 0, 0, 0, 0, TRUE, $5)`,
        [regId, bizId, branchId, todayDate, `${todayDate} 08:00`]
      );

      await client.query(
        `INSERT INTO users (
           id, tenant_id, branch_id, branch_name, name, email, phone,
           password_hash, pin_hash, role, status, last_active
         ) VALUES ($1, $2, $3, 'Main Branch', $4, $5, $6, $7, $8, 'OWNER', 'Active', 'Sasa hivi')`,
        [userId, bizId, branchId, ownerName, ownerEmail, ownerPhone, passwordHash, pinHash]
      );

      await client.query(
        `INSERT INTO notifications (id, tenant_id, title, message, type, read, action_url)
         VALUES ($1, $2, 'Karibu TradePOS!', 'Akaunti yako ya biashara imeundwa. Kamilisha malipo ya leseni kwenye Malipo & Leseni ili kuanza kutumia huduma zote.', 'PAYMENT', FALSE, 'subscription')`,
        [`ntf-${randomUUID()}`, bizId]
      );

      await recordAuditLog(client, {
        tenantId: bizId,
        userName: ownerName,
        action: "BUSINESS_REGISTERED",
        details: `Biashara mpya imesajiliwa: ${bizName} (${plan}) - Inasubiri uthibitisho wa malipo ya leseni`,
        ipAddress: clientIp,
      });

      return { duplicate: false as const };
    });

    if (created.duplicate) {
      return NextResponse.json(
        { error: "Barua pepe hii tayari imesajiliwa kwenye mfumo." },
        { status: 409 }
      );
    }

    const cookieVal = await createServerSession({
      userId,
      tenantId: bizId,
      role: "OWNER",
      ipAddress: clientIp,
      userAgent: req.headers.get("user-agent") || "unknown",
    });

    const response = NextResponse.json(
      {
        success: true,
        user: {
          id: userId,
          name: ownerName,
          email: ownerEmail,
          phone: ownerPhone,
          role: "OWNER",
          businessId: bizId,
          branchId,
        },
      },
      { status: 201 }
    );
    attachSessionCookie(response, req, cookieVal);
    return response;
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kusajili biashara kwa sasa." },
      { status: 500 }
    );
  }
}
