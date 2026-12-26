import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp } from "@/lib/auth";
import { withTenantDb } from "@/lib/db";
import { checkWindowRateLimit } from "@/lib/rateLimit";

interface StoreContextPayload {
  business?: { name?: string; currency?: string };
  totalRevenue?: number;
  productCount?: number;
  lowStockCount?: number;
}

function buildLocalBusinessBrief(prompt: string, ctx: StoreContextPayload, lang: string): string {
  const lower = prompt.toLowerCase();
  const biz = ctx.business?.name || "Biashara yako";
  const cur = ctx.business?.currency || "TZS";
  const rev = Number(ctx.totalRevenue || 0).toLocaleString();
  const low = Number(ctx.lowStockCount || 0);
  const count = Number(ctx.productCount || 0);

  if (lower.includes("stoo") || lower.includes("stock") || lower.includes("inventory")) {
    return lang === "en"
      ? `Stock Analysis for ${biz}: You have ${count} active products tracked, with ${low} item(s) at or below minimum stock levels. Prioritize restocking low-stock items to prevent lost sales.`
      : `Uchambuzi wa Stoo (${biz}): Kuna bidhaa ${count} zilizosajiliwa, na bidhaa ${low} zimefikia kiwango cha chini cha tahadhari. Hakikisha unaongeza mzigo wa bidhaa hizo mapema ili usipoteze wateja.`;
  }

  return lang === "en"
    ? `Business Snapshot (${biz}): Recorded sales total ${cur} ${rev}, with ${count} tracked items (${low} low-stock alerts). Ask me specifically about sales trends, low stock, expenses, or daily shift reconciliation.`
    : `Muhtasari wa ${biz}: Jumla ya mauzo yaliyorekodiwa ni ${cur} ${rev}, ikiwa na bidhaa ${count} kwenye stoo (${low} zimepungua chini ya kiwango). Unaweza kuniuliza kuhusu stoo, matumizi, au faida ya mauzo.`;
}

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const clientIp = getClientIp(req);
    const rateKey = `ai:${session.userId}:${clientIp}`;
    const limit = await checkWindowRateLimit(rateKey, 30, 5 * 60);
    if (limit.blocked) {
      return NextResponse.json(
        { error: "Umetuma maombi mengi kwa haraka. Tafadhali subiri kidogo." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }

    const body = await req.json().catch(() => null);
    const message = String(body?.message || body?.query || "").trim().slice(0, 1500);
    const language = body?.language === "en" ? "en" : "sw";

    if (!message) {
      return NextResponse.json(
        { error: "Tafadhali andika swali au ombi lako." },
        { status: 400 }
      );
    }

    // Load verified summary metrics directly from PostgreSQL (never trust client context blindly)
    const dbSummary = await withTenantDb(session.effectiveTenantId, async (client) => {
      const bizQ = await client.query<{ name: string; currency: string }>(
        `SELECT name, currency FROM businesses WHERE id = $1`,
        [session.effectiveTenantId]
      );
      const salesQ = await client.query<{ rev: number }>(
        `SELECT COALESCE(SUM(total), 0)::float8 AS rev FROM sales WHERE tenant_id = $1 AND status = 'COMPLETED'`,
        [session.effectiveTenantId]
      );
      const stockQ = await client.query<{ total_cnt: number; low_cnt: number }>(
        `SELECT COUNT(*)::int AS total_cnt,
                COUNT(*) FILTER (WHERE stock_quantity <= min_stock)::int AS low_cnt
         FROM products WHERE tenant_id = $1 AND COALESCE(is_deleted, FALSE) = FALSE`,
        [session.effectiveTenantId]
      );
      return {
        business: bizQ.rows[0],
        totalRevenue: salesQ.rows[0]?.rev || 0,
        productCount: stockQ.rows[0]?.total_cnt || 0,
        lowStockCount: stockQ.rows[0]?.low_cnt || 0,
      };
    });

    const upstreamUrl = process.env.COPETRA_API_URL?.trim();
    if (upstreamUrl && upstreamUrl.startsWith("https://")) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const upstreamRes = await fetch(`${upstreamUrl.replace(/\/+$/, "")}/v1/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message,
            language,
            context: dbSummary,
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (upstreamRes.ok) {
          const data = (await upstreamRes.json()) as {
            reply?: string;
            response?: string;
            message?: string;
          };
          const answer = data.reply || data.response || data.message;
          if (answer) {
            return NextResponse.json({
              reply: answer,
              response: answer,
              source: "assistant",
            });
          }
        }
      } catch {
        // Fallback gracefully without leaking upstream URL or error stack
      }
    }

    const localAnswer = buildLocalBusinessBrief(message, dbSummary, language);
    return NextResponse.json({
      reply: localAnswer,
      response: localAnswer,
      source: "analytics",
    });
  } catch {
    return NextResponse.json(
      { error: "Msaidizi wa akili bandia hapatikani kwa muda huu." },
      { status: 500 }
    );
  }
}
