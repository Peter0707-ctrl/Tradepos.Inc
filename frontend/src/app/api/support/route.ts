import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const title = String(body?.title || "").trim();
    const description = String(body?.description || "").trim();
    const category = String(body?.category || "GENERAL").toUpperCase();
    const priority = String(body?.priority || "NORMAL").toUpperCase();
    const contactPhone = String(body?.contactPhone || session.phone || "").trim();

    if (!title || !description) {
      return NextResponse.json(
        { error: "Kichwa na maelezo ya tatizo vinahitajika." },
        { status: 400 }
      );
    }

    const tenantId = session.effectiveTenantId;
    const id = `tkt-${randomUUID().slice(0, 12)}`;
    const ticketNumber = `TKT-${Math.floor(100000 + Math.random() * 900000)}`;

    const created = await withTenantDb(tenantId, async (client) => {
      const bizQ = await client.query<{ name: string }>(
        `SELECT name FROM businesses WHERE id = $1`,
        [tenantId]
      );
      const tenantName = bizQ.rows[0]?.name || "Merchant";

      await client.query(
        `INSERT INTO support_tickets (
           id, ticket_number, tenant_id, tenant_name, reported_by, contact_phone,
           title, description, category, priority, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'OPEN')`,
        [
          id,
          ticketNumber,
          tenantId,
          tenantName,
          session.name,
          contactPhone,
          title,
          description,
          category,
          priority,
        ]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "SUPPORT_TICKET_CREATED",
        details: `Tiketi ya msaada ${ticketNumber} imefunguliwa: ${title}`,
        ipAddress: getClientIp(req),
      });

      return {
        id,
        ticketNumber,
        tenantId,
        tenantName,
        reportedBy: session.name,
        contactPhone,
        title,
        description,
        category,
        priority,
        status: "OPEN" as const,
        createdAt: new Date().toISOString(),
      };
    });

    return NextResponse.json({ success: true, ticket: created }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kutuma tiketi ya msaada." },
      { status: 500 }
    );
  }
}
