import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import { safeNonNegativeNumber, safePositiveInt, sanitizeText } from "@/lib/validate";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const customerName = sanitizeText(body?.customerName, 140);
    const phone = sanitizeText(body?.phone, 40);
    const address = sanitizeText(body?.address, 250);
    const itemsRaw = Array.isArray(body?.items) ? body.items.slice(0, 100) : [];
    const deliveryFee = safeNonNegativeNumber(body?.deliveryFee, 0);
    const driverName = body?.driverName ? sanitizeText(body.driverName, 120) : null;
    const driverPhone = body?.driverPhone ? sanitizeText(body.driverPhone, 40) : null;
    const packedBy = body?.packedBy ? sanitizeText(body.packedBy, 120) : null;
    const issueNotes = body?.issueNotes ? sanitizeText(body.issueNotes, 500) : null;

    if (!customerName || !phone || !address || itemsRaw.length === 0) {
      return NextResponse.json(
        { error: "Jina, simu, anuani na bidhaa vinahitajika." },
        { status: 400 }
      );
    }

    const tenantId = session.effectiveTenantId;
    const items = itemsRaw.map((i: { productName?: string; quantity?: number; price?: number }) => ({
      productName: sanitizeText(i?.productName || "Item", 160) || "Item",
      quantity: safePositiveInt(i?.quantity, 1, 100_000),
      price: safeNonNegativeNumber(i?.price, 0),
    }));
    const itemsTotal = items.reduce((sum: number, it: { quantity: number; price: number }) => sum + it.quantity * it.price, 0);
    const total = safeNonNegativeNumber(body?.total, 0) > 0 ? safeNonNegativeNumber(body?.total, itemsTotal + deliveryFee) : itemsTotal + deliveryFee;

    const orderId = `ord-${randomUUID().slice(0, 12)}`;
    const deliveryId = `del-${randomUUID().slice(0, 12)}`;
    const orderNumber = `ORD-${Math.floor(100000 + Math.random() * 900000)}`;

    const res = await withTenantDb(tenantId, async (client) => {
      // Reserve stock for matching inventory items
      for (const item of items) {
        const prodQ = await client.query<{
          id: string;
          branch_id: string | null;
          name: string;
          stock_quantity: number;
          buying_price: number;
        }>(
          `SELECT id, branch_id, name, stock_quantity, buying_price
           FROM products
           WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND COALESCE(is_deleted, FALSE) = FALSE
           LIMIT 1 FOR UPDATE`,
          [tenantId, item.productName]
        );
        const prod = prodQ.rows[0];
        if (prod) {
          if (prod.stock_quantity < item.quantity) {
            return {
              error: `Stoo ya "${prod.name}" haitoshi kwa oda hii (${prod.stock_quantity} zipo, unahitaji ${item.quantity}).`,
              status: 400 as const,
            };
          }
          await client.query(
            `UPDATE products SET stock_quantity = stock_quantity - $1 WHERE id = $2 AND tenant_id = $3`,
            [item.quantity, prod.id, tenantId]
          );
          await client.query(
            `INSERT INTO stock_movements (
               id, tenant_id, branch_id, product_id, product_name, type, quantity,
               reason, unit_cost, total_value, recorded_by, notes
             ) VALUES ($1, $2, $3, $4, $5, 'OUT', $6, 'ONLINE_ORDER_SALE', $7, $8, $9, $10)`,
            [
              `mov-${randomUUID().slice(0, 12)}`,
              tenantId,
              prod.branch_id || session.branchId || null,
              prod.id,
              prod.name,
              item.quantity,
              Number(prod.buying_price || 0),
              item.quantity * Number(prod.buying_price || 0),
              session.name,
              `Oda ya Delivery ${orderNumber}`,
            ]
          );
        }
      }

      await client.query(
        `INSERT INTO online_orders (
           id, tenant_id, order_number, customer_name, phone, address, items_json,
           total, delivery_fee, driver_name, driver_phone, packed_by, issue_notes, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, 'PENDING')`,
        [
          orderId,
          tenantId,
          orderNumber,
          customerName,
          phone,
          address,
          JSON.stringify(items),
          total,
          deliveryFee,
          driverName,
          driverPhone,
          packedBy,
          issueNotes,
        ]
      );

      await client.query(
        `INSERT INTO deliveries (
           id, tenant_id, order_number, customer_name, phone, address, driver_name, fee, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING')`,
        [
          deliveryId,
          tenantId,
          orderNumber,
          customerName,
          phone,
          address,
          driverName || "Boda Express",
          deliveryFee,
        ]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "ONLINE_ORDER_CREATED",
        details: `Oda mpya ya usafirishaji ${orderNumber}: ${customerName} (TZS ${total.toLocaleString()})`,
        ipAddress: getClientIp(req),
      });

      return {
        status: 201 as const,
        order: {
          id: orderId,
          tenantId,
          orderNumber,
          customerName,
          phone,
          address,
          items,
          total,
          deliveryFee,
          driverName: driverName || undefined,
          driverPhone: driverPhone || undefined,
          packedBy: packedBy || undefined,
          issueNotes: issueNotes || undefined,
          status: "PENDING" as const,
          createdAt: new Date().toISOString(),
        },
        delivery: {
          id: deliveryId,
          tenantId,
          orderNumber,
          customerName,
          phone,
          address,
          driverName: driverName || "Boda Express",
          fee: deliveryFee,
          status: "PENDING" as const,
          createdAt: new Date().toISOString(),
        },
      };
    });

    if ("error" in res) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    return NextResponse.json({ success: true, order: res.order, delivery: res.delivery }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kuhifadhi oda ya usafirishaji." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const id = String(body?.id || "").trim();
    const kind = String(body?.kind || "online_order");
    if (!id) {
      return NextResponse.json({ error: "ID inahitajika." }, { status: 400 });
    }

    const tenantId = session.effectiveTenantId;

    await withTenantDb(tenantId, async (client) => {
      if (kind === "delivery") {
        await client.query(
          `UPDATE deliveries SET status = $1 WHERE id = $2 AND tenant_id = $3`,
          [String(body?.status || "PENDING"), id, tenantId]
        );
      } else {
        const curQ = await client.query<{
          order_number: string;
          status: string;
          items_json: { productName: string; quantity: number }[];
        }>(
          `SELECT order_number, status, items_json FROM online_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
          [id, tenantId]
        );
        const cur = curQ.rows[0];
        if (!cur) return;

        const nextStatus = body?.status ? String(body.status) : cur.status;
        if (cur.status !== "CANCELLED" && nextStatus === "CANCELLED") {
          // Restore reserved stock when cancelling an active order
          const items = Array.isArray(cur.items_json) ? cur.items_json : [];
          for (const item of items) {
            const pQ = await client.query<{ id: string; branch_id: string | null; buying_price: number }>(
              `SELECT id, branch_id, buying_price FROM products
               WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND COALESCE(is_deleted, FALSE) = FALSE
               LIMIT 1 FOR UPDATE`,
              [tenantId, item.productName]
            );
            const p = pQ.rows[0];
            if (p) {
              await client.query(
                `UPDATE products SET stock_quantity = stock_quantity + $1 WHERE id = $2 AND tenant_id = $3`,
                [item.quantity, p.id, tenantId]
              );
              await client.query(
                `INSERT INTO stock_movements (
                   id, tenant_id, branch_id, product_id, product_name, type, quantity,
                   reason, unit_cost, total_value, recorded_by, notes
                 ) VALUES ($1, $2, $3, $4, $5, 'IN', $6, 'ORDER_CANCELLED', $7, $8, $9, $10)`,
                [
                  `mov-${randomUUID().slice(0, 12)}`,
                  tenantId,
                  p.branch_id,
                  p.id,
                  item.productName,
                  item.quantity,
                  Number(p.buying_price || 0),
                  item.quantity * Number(p.buying_price || 0),
                  session.name,
                  `Oda ${cur.order_number} imesitishwa`,
                ]
              );
            }
          }
        }

        await client.query(
          `UPDATE online_orders SET
             status = COALESCE($1, status),
             driver_name = COALESCE($2, driver_name),
             driver_phone = COALESCE($3, driver_phone),
             packed_by = COALESCE($4, packed_by),
             issue_notes = COALESCE($5, issue_notes)
           WHERE id = $6 AND tenant_id = $7`,
          [
            body?.status ? String(body.status) : null,
            body?.driverName !== undefined ? String(body.driverName) : null,
            body?.driverPhone !== undefined ? String(body.driverPhone) : null,
            body?.packedBy !== undefined ? String(body.packedBy) : null,
            body?.issueNotes !== undefined ? String(body.issueNotes) : null,
            id,
            tenantId,
          ]
        );

        await client.query(
          `UPDATE deliveries SET
             status = CASE WHEN $1 = 'CONFIRMED' THEN 'ASSIGNED' ELSE COALESCE($1, status) END,
             driver_name = COALESCE($2, driver_name)
           WHERE tenant_id = $3 AND order_number = $4`,
          [
            body?.status ? String(body.status) : null,
            body?.driverName ? String(body.driverName) : null,
            tenantId,
            cur.order_number,
          ]
        );
      }

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "DELIVERY_UPDATED",
        details: `Hali ya usafirishaji ${id} imesasishwa`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kusasisha oda ya usafirishaji." },
      { status: 500 }
    );
  }
}
