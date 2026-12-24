import { NextRequest, NextResponse } from "next/server";
import {
  getAuthenticatedSession,
  getClientIp,
  hashSecret,
  invalidateUserSessions,
} from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { checkDatabaseHealth, withSystemDb } from "@/lib/db";
import { getEatDateStr } from "@/lib/timezone";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.isSuperAdmin || session.role !== "SUPER_ADMIN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const dbHealth = await checkDatabaseHealth();
    const overview = await withSystemDb(async (client) => {
      const businessesQ = await client.query<{
        id: string;
        name: string;
        business_type: string;
        location: string | null;
        currency: string;
        tax_rate: number;
        phone: string | null;
        email: string | null;
        subscription_plan: string;
        subscription_status: string;
        subscription_expiry: string | null;
      }>(
        `SELECT id, name, business_type, location, currency, tax_rate, phone, email,
                subscription_plan, subscription_status,
                COALESCE(TO_CHAR(subscription_expiry, 'YYYY-MM-DD'), '') AS subscription_expiry
         FROM businesses ORDER BY created_at DESC`
      );

      const branchesQ = await client.query<{
        id: string;
        tenant_id: string;
        name: string;
        location: string | null;
        is_main: boolean;
        phone: string | null;
      }>(`SELECT id, tenant_id, name, location, is_main, phone FROM branches`);

      const branchesByBiz = new Map<string, { id: string; name: string; location: string; isMain: boolean; phone: string }[]>();
      for (const b of branchesQ.rows) {
        const list = branchesByBiz.get(b.tenant_id) || [];
        list.push({
          id: b.id,
          name: b.name,
          location: b.location || "",
          isMain: Boolean(b.is_main),
          phone: b.phone || "",
        });
        branchesByBiz.set(b.tenant_id, list);
      }

      const usersQ = await client.query<{
        id: string;
        tenant_id: string;
        name: string;
        email: string;
        phone: string;
        avatar_url: string | null;
        role: string;
        branch_name: string | null;
        status: string;
        last_active: string | null;
      }>(
        `SELECT id, tenant_id, name, email, phone, avatar_url, role, branch_name, status, last_active
         FROM users ORDER BY created_at DESC LIMIT 500`
      );

      const ticketsQ = await client.query<{
        id: string;
        ticket_number: string;
        tenant_id: string;
        tenant_name: string;
        reported_by: string;
        contact_phone: string;
        title: string;
        description: string;
        category: string;
        priority: string;
        status: string;
        resolution_notes: string | null;
        assigned_to: string | null;
        created_at: Date;
        resolved_at: string | null;
      }>(`SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT 300`);

      const paymentsQ = await client.query<{
        id: string;
        tenant_id: string;
        merchant_reference: string;
        order_tracking_id: string | null;
        plan_id: string;
        months: number;
        amount: number;
        payment_method: string;
        manual_reference: string | null;
        status: string;
        created_at: Date;
        verified_at: Date | null;
      }>(
        `SELECT id, tenant_id, merchant_reference, order_tracking_id, plan_id, months,
                amount, payment_method, manual_reference, status, created_at, verified_at
         FROM subscription_payments ORDER BY created_at DESC LIMIT 200`
      );

      const logsQ = await client.query<{
        id: string;
        tenant_id: string | null;
        user_name: string;
        action: string;
        details: string | null;
        ip_address: string | null;
        timestamp: Date;
      }>(`SELECT id, tenant_id, user_name, action, details, ip_address, timestamp FROM audit_logs ORDER BY timestamp DESC LIMIT 250`);

      return {
        businesses: businessesQ.rows.map((biz) => ({
          id: biz.id,
          name: biz.name,
          businessType: biz.business_type,
          location: biz.location || "",
          currency: biz.currency,
          taxRate: Number(biz.tax_rate ?? 18),
          phone: biz.phone || "",
          email: biz.email || "",
          subscriptionPlan: biz.subscription_plan,
          subscriptionStatus: biz.subscription_status,
          subscriptionExpiry: biz.subscription_expiry || getEatDateStr(0),
          branches: branchesByBiz.get(biz.id) || [],
        })),
        users: usersQ.rows.map((u) => ({
          id: u.id,
          tenantId: u.tenant_id,
          name: u.name,
          email: u.email,
          phone: u.phone,
          avatar: u.avatar_url || undefined,
          role: u.role,
          branch: u.branch_name || "Main Branch",
          status: u.status,
          lastActive: u.last_active || "Sasa hivi",
        })),
        supportTickets: ticketsQ.rows.map((t) => ({
          id: t.id,
          ticketNumber: t.ticket_number,
          tenantId: t.tenant_id,
          tenantName: t.tenant_name,
          reportedBy: t.reported_by,
          contactPhone: t.contact_phone,
          title: t.title,
          description: t.description,
          category: t.category,
          priority: t.priority,
          status: t.status,
          resolutionNotes: t.resolution_notes || undefined,
          assignedTo: t.assigned_to || undefined,
          createdAt: t.created_at instanceof Date ? t.created_at.toISOString() : String(t.created_at),
          resolvedAt: t.resolved_at || undefined,
        })),
        payments: paymentsQ.rows.map((p) => ({
          id: p.id,
          tenantId: p.tenant_id,
          merchantReference: p.merchant_reference,
          orderTrackingId: p.order_tracking_id,
          planId: p.plan_id,
          months: p.months,
          amount: Number(p.amount),
          paymentMethod: p.payment_method,
          manualReference: p.manual_reference,
          status: p.status,
          createdAt: p.created_at instanceof Date ? p.created_at.toISOString() : String(p.created_at),
          verifiedAt: p.verified_at ? p.verified_at.toISOString() : null,
        })),
        auditLogs: logsQ.rows.map((l) => ({
          id: l.id,
          tenantId: l.tenant_id || "platform",
          userName: l.user_name,
          action: l.action,
          details: l.details || "",
          ipAddress: l.ip_address || undefined,
          timestamp: l.timestamp instanceof Date ? l.timestamp.toISOString() : String(l.timestamp),
        })),
      };
    });

    return NextResponse.json({
      success: true,
      systemHealth: {
        databaseConnected: dbHealth.connected,
        dbLatencyMs: dbHealth.latencyMs,
        totalTenants: overview.businesses.length,
        totalUsers: overview.users.length,
        openTickets: overview.supportTickets.filter((t) => t.status !== "RESOLVED").length,
      },
      ...overview,
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to load admin overview" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.isSuperAdmin || session.role !== "SUPER_ADMIN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const action = String(body?.action || "");
    const clientIp = getClientIp(req);

    if (action === "impersonate") {
      const tenantId = body?.tenantId ? String(body.tenantId).trim() : null;
      await withSystemDb(async (client) => {
        if (tenantId) {
          const check = await client.query(`SELECT id FROM businesses WHERE id = $1`, [tenantId]);
          if (check.rows.length === 0) throw new Error("NOT_FOUND");
        }
        await client.query(
          `UPDATE sessions SET impersonating_tenant_id = $1 WHERE id = $2`,
          [tenantId, session.sessionId]
        );
        await recordAuditLog(client, {
          tenantId,
          userName: "Platform Administrator",
          action: tenantId ? "ADMIN_IMPERSONATION_START" : "ADMIN_IMPERSONATION_END",
          details: tenantId
            ? `Msimamizi ameingia kwenye duka ${tenantId}`
            : "Msimamizi ametoka kwenye modi ya duka",
          ipAddress: clientIp,
        });
      });
      return NextResponse.json({ success: true, impersonatingTenantId: tenantId });
    }

    if (action === "extend_subscription") {
      const tenantId = String(body?.tenantId || "").trim();
      const months = Math.max(1, Math.min(36, Math.floor(Number(body?.months) || 1)));
      await withSystemDb(async (client) => {
        await client.query(
          `UPDATE businesses SET
             subscription_status = 'ACTIVE',
             subscription_expiry = (GREATEST(COALESCE(subscription_expiry, CURRENT_DATE), CURRENT_DATE) + ($1 || ' months')::interval)::date,
             updated_at = NOW()
           WHERE id = $2`,
          [String(months), tenantId]
        );
        await recordAuditLog(client, {
          tenantId,
          userName: "Platform Administrator",
          action: "SUBSCRIPTION_EXTENDED",
          details: `Leseni imeongezwa kwa miezi ${months} na msimamizi wa mfumo`,
          ipAddress: clientIp,
        });
      });
      return NextResponse.json({ success: true });
    }

    if (action === "toggle_status") {
      const tenantId = String(body?.tenantId || "").trim();
      const nextStatus = body?.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE";
      await withSystemDb(async (client) => {
        await client.query(
          `UPDATE businesses SET subscription_status = $1, updated_at = NOW() WHERE id = $2`,
          [nextStatus, tenantId]
        );
        await recordAuditLog(client, {
          tenantId,
          userName: "Platform Administrator",
          action: "TENANT_STATUS_CHANGED",
          details: `Hali ya leseni ya duka imebadilishwa kwenda ${nextStatus}`,
          ipAddress: clientIp,
        });
      });
      return NextResponse.json({ success: true });
    }

    if (action === "reset_credentials") {
      const userId = String(body?.userId || "").trim();
      const newPassword = body?.password ? String(body.password) : "";
      const newPin = body?.pin ? String(body.pin).trim() : "";

      if (newPassword && (newPassword.length < 8 || newPassword.length > 128)) {
        return NextResponse.json(
          { error: "Password length must be between 8 and 128 characters" },
          { status: 400 }
        );
      }
      if (newPin && !/^\d{4}$/.test(newPin)) {
        return NextResponse.json({ error: "PIN must be 4 digits" }, { status: 400 });
      }
      if (!newPassword && !newPin) {
        return NextResponse.json({ error: "Nothing to reset" }, { status: 400 });
      }

      const passwordHashNext = newPassword ? await hashSecret(newPassword) : null;
      const pinHashNext = newPin ? await hashSecret(newPin) : null;

      await withSystemDb(async (client) => {
        const uQ = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM users WHERE id = $1`,
          [userId]
        );
        const tenantId = uQ.rows[0]?.tenant_id || null;
        if (passwordHashNext) {
          await client.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [
            passwordHashNext,
            userId,
          ]);
        }
        if (pinHashNext) {
          await client.query(`UPDATE users SET pin_hash = $1 WHERE id = $2`, [
            pinHashNext,
            userId,
          ]);
        }
        await recordAuditLog(client, {
          tenantId,
          userName: "Platform Administrator",
          action: "ADMIN_CREDENTIAL_RESET",
          details: `Msimamizi amebadilisha nywila/PIN ya mtumiaji ${userId}`,
          ipAddress: clientIp,
        });
      });

      await invalidateUserSessions(userId);
      return NextResponse.json({ success: true });
    }

    if (action === "update_ticket") {
      const ticketId = String(body?.ticketId || "").trim();
      const status = String(body?.status || "RESOLVED").toUpperCase();
      const notes = body?.resolutionNotes ? String(body.resolutionNotes) : null;
      await withSystemDb(async (client) => {
        await client.query(
          `UPDATE support_tickets
           SET status = $1,
               resolution_notes = COALESCE($2, resolution_notes),
               resolved_at = CASE WHEN $1 = 'RESOLVED' THEN NOW()::text ELSE resolved_at END
           WHERE id = $3`,
          [status, notes, ticketId]
        );
      });
      return NextResponse.json({ success: true });
    }

    if (action === "approve_manual_payment") {
      const paymentId = String(body?.paymentId || "").trim();
      const approve = Boolean(body?.approve);

      await withSystemDb(async (client) => {
        const pQ = await client.query<{
          id: string;
          tenant_id: string;
          plan_id: string;
          months: number;
          amount: number;
          merchant_reference: string;
          status: string;
        }>(
          `SELECT id, tenant_id, plan_id, months, amount, merchant_reference, status
           FROM subscription_payments WHERE id = $1 FOR UPDATE`,
          [paymentId]
        );
        const pay = pQ.rows[0];
        if (!pay || pay.status === "COMPLETED") return;

        if (approve) {
          await client.query(
            `UPDATE subscription_payments
             SET status = 'COMPLETED', verified_at = NOW()
             WHERE id = $1`,
            [paymentId]
          );
          await client.query(
            `UPDATE businesses
             SET subscription_plan = $1,
                 subscription_status = 'ACTIVE',
                 subscription_expiry = (GREATEST(COALESCE(subscription_expiry, CURRENT_DATE), CURRENT_DATE) + ($2 || ' months')::interval)::date,
                 updated_at = NOW()
             WHERE id = $3`,
            [pay.plan_id, String(pay.months), pay.tenant_id]
          );
          await recordAuditLog(client, {
            tenantId: pay.tenant_id,
            userName: "Platform Administrator",
            action: "SUBSCRIPTION_RENEWED",
            details: `Malipo ya leseni yamethibitishwa (${pay.merchant_reference}) - ${pay.plan_id} TZS ${pay.amount.toLocaleString()}`,
            ipAddress: clientIp,
          });
        } else {
          await client.query(
            `UPDATE subscription_payments SET status = 'FAILED', verified_at = NOW() WHERE id = $1`,
            [paymentId]
          );
        }
      });

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Admin action failed" }, { status: 500 });
  }
}
