import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import {
  extractIdempotencyKey,
  hashIdempotencyPayload,
  lookupIdempotencyRecord,
  nextSequentialNumber,
  saveIdempotencyRecord,
} from "@/lib/erp";
import { getEatDateStr } from "@/lib/timezone";
import { safeNonNegativeNumber, safePositiveInt, sanitizeText } from "@/lib/validate";

const PO_ROLES = ["OWNER", "MANAGER", "ACCOUNTANT", "STOREKEEPER", "SUPER_ADMIN"] as const;

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, [...PO_ROLES])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const supplierId = String(body?.supplierId || "").trim();
    const items = Array.isArray(body?.items) ? body.items : [];
    const dueDate = String(body?.dueDate || getEatDateStr(7));

    if (!supplierId || items.length === 0) {
      return NextResponse.json(
        { error: "Msambazaji na bidhaa za oda vinahitajika." },
        { status: 400 }
      );
    }

    const normalizedItems = items.slice(0, 200).map((it: { productName?: string; quantity?: number; buyingPrice?: number }) => {
      const qty = safePositiveInt(it?.quantity, 1, 100_000);
      const price = safeNonNegativeNumber(it?.buyingPrice, 0);
      return {
        productName: sanitizeText(it?.productName || "Item", 160) || "Item",
        quantity: qty,
        buyingPrice: price,
        total: qty * price,
      };
    });

    const totalAmount = normalizedItems.reduce((s: number, i: { total: number }) => s + i.total, 0);
    const paidAmount = Math.min(totalAmount, safeNonNegativeNumber(body?.paidAmount, 0));
    const tenantId = session.effectiveTenantId;
    const poId = `po-${randomUUID().slice(0, 12)}`;
    const idempotencyKey = extractIdempotencyKey(req, body);
    const reqHash = hashIdempotencyPayload(body);

    const created = await withTenantDb(tenantId, async (client) => {
      if (idempotencyKey) {
        const cached = await lookupIdempotencyRecord(
          client,
          tenantId,
          idempotencyKey,
          "POST:/api/purchase-orders",
          reqHash
        );
        if (cached.hit) {
          return { replayed: true as const, status: cached.statusCode, payload: cached.responseJson };
        }
      }

      const supQ = await client.query<{ name: string }>(
        `SELECT name FROM suppliers WHERE id = $1 AND tenant_id = $2`,
        [supplierId, tenantId]
      );
      if (!supQ.rows[0]) {
        return null;
      }
      const supplierName = supQ.rows[0].name;
      const orderNumber = await nextSequentialNumber(client, tenantId, "PO", dueDate);

      await client.query(
        `INSERT INTO purchase_orders (
           id, tenant_id, supplier_id, supplier_name, order_number, items_json,
           total_amount, paid_amount, status, due_date
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, 'ORDERED', $9)`,
        [
          poId,
          tenantId,
          supplierId,
          supplierName,
          orderNumber,
          JSON.stringify(normalizedItems),
          totalAmount,
          paidAmount,
          dueDate,
        ]
      );

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "PURCHASE_ORDER_CREATED",
        details: `Oda mpya ya mzigo ${orderNumber} kwa ${supplierName} (TZS ${totalAmount.toLocaleString()})`,
        ipAddress: getClientIp(req),
      });

      const poObj = {
        id: poId,
        tenantId,
        supplierId,
        supplierName,
        orderNumber,
        items: normalizedItems,
        totalAmount,
        paidAmount,
        status: "ORDERED" as const,
        dueDate,
        createdAt: new Date().toISOString(),
      };

      if (idempotencyKey) {
        await saveIdempotencyRecord(client, {
          tenantId,
          idempotencyKey,
          routeKey: "POST:/api/purchase-orders",
          requestHash: reqHash,
          statusCode: 201,
          responseJson: { success: true, purchaseOrder: poObj },
        });
      }

      return poObj;
    });

    if (!created) {
      return NextResponse.json({ error: "Msambazaji hakupatikana." }, { status: 404 });
    }
    if ("replayed" in created) {
      return NextResponse.json(created.payload, { status: created.status });
    }
    return NextResponse.json({ success: true, purchaseOrder: created }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kutengeneza oda ya mzigo." },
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
    if (!isRoleAllowed(session.role, [...PO_ROLES])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const id = String(body?.id || "").trim();
    const action = String(body?.action || "");
    const tenantId = session.effectiveTenantId;
    const today = getEatDateStr(0);

    if (!id) {
      return NextResponse.json({ error: "Order ID required" }, { status: 400 });
    }

    const res = await withTenantDb(tenantId, async (client) => {
      const poQ = await client.query<{
        id: string;
        supplier_id: string;
        supplier_name: string;
        order_number: string;
        items_json: { productName: string; quantity: number; buyingPrice: number; total: number }[];
        total_amount: number;
        paid_amount: number;
        status: string;
      }>(
        `SELECT id, supplier_id, supplier_name, order_number, items_json, total_amount, paid_amount, status
         FROM purchase_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [id, tenantId]
      );

      const po = poQ.rows[0];
      if (!po) return { error: "Oda haikupatikana.", status: 404 as const };

      if (action === "receive") {
        if (po.status === "RECEIVED" || po.status === "PAID") {
          return { error: "Mzigo wa oda hii tayari ulipokelewa.", status: 409 as const };
        }

        const firstBranch = await client.query<{ id: string }>(
          `SELECT id FROM branches WHERE tenant_id = $1 ORDER BY is_main DESC, created_at ASC LIMIT 1`,
          [tenantId]
        );
        const branchId = session.branchId || firstBranch.rows[0]?.id || null;

        const items = Array.isArray(po.items_json) ? po.items_json : [];
        for (const item of items) {
          const pMatch = await client.query<{ id: string; stock_quantity: number }>(
            `SELECT id, stock_quantity FROM products
             WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND COALESCE(is_deleted, FALSE) = FALSE
             LIMIT 1 FOR UPDATE`,
            [tenantId, item.productName]
          );

          let productId = pMatch.rows[0]?.id;
          if (productId) {
            await client.query(
              `UPDATE products SET stock_quantity = stock_quantity + $1, buying_price = CASE WHEN $2 > 0 THEN $2 ELSE buying_price END
               WHERE id = $3 AND tenant_id = $4`,
              [item.quantity, item.buyingPrice, productId, tenantId]
            );
          } else {
            productId = `prod-${randomUUID().slice(0, 12)}`;
            await client.query(
              `INSERT INTO products (id, tenant_id, branch_id, name, sku, category, buying_price, selling_price, stock_quantity, supplier_id, is_deleted)
               VALUES ($1, $2, $3, $4, $5, 'General', $6, $7, $8, $9, FALSE)`,
              [
                productId,
                tenantId,
                branchId,
                item.productName,
                `PO-${Date.now().toString().slice(-6)}`,
                item.buyingPrice,
                Math.round(item.buyingPrice * 1.25),
                item.quantity,
                po.supplier_id,
              ]
            );
          }

          await client.query(
            `INSERT INTO stock_movements (
               id, tenant_id, branch_id, product_id, product_name, type, quantity,
               reason, unit_cost, total_value, recorded_by, notes
             ) VALUES ($1, $2, $3, $4, $5, 'IN', $6, 'PURCHASE_ORDER_RECEIPT', $7, $8, $9, $10)`,
            [
              `mov-${randomUUID().slice(0, 12)}`,
              tenantId,
              branchId,
              productId,
              item.productName,
              item.quantity,
              item.buyingPrice,
              item.quantity * item.buyingPrice,
              session.name,
              `Upokeaji wa mzigo ${po.order_number}`,
            ]
          );
        }

        const owedDelta = Math.max(0, Number(po.total_amount) - Number(po.paid_amount));
        await client.query(
          `UPDATE purchase_orders SET status = 'RECEIVED' WHERE id = $1 AND tenant_id = $2`,
          [id, tenantId]
        );
        await client.query(
          `UPDATE suppliers
           SET total_purchased = total_purchased + $1,
               amount_owed = amount_owed + $2,
               last_purchase_date = $3
           WHERE id = $4 AND tenant_id = $5`,
          [po.total_amount, owedDelta, today, po.supplier_id, tenantId]
        );

        await recordAuditLog(client, {
          tenantId,
          userName: session.name,
          action: "PO_STOCK_RECEIVED",
          details: `Mzigo wa oda ${po.order_number} umepokelewa na kuongezwa kwenye stoo`,
          ipAddress: getClientIp(req),
        });
        return { status: 200 as const };
      }

      if (action === "pay") {
        const payAmount = safeNonNegativeNumber(body?.amount, 0);
        const remaining = Math.max(0, Number(po.total_amount) - Number(po.paid_amount));
        if (payAmount <= 0 || remaining <= 0) {
          return { error: "Kiasi cha malipo si sahihi au oda imekwishalipwa.", status: 400 as const };
        }
        const applied = Math.min(remaining, payAmount);
        const newPaid = Number(po.paid_amount) + applied;
        const newStatus = newPaid >= Number(po.total_amount) ? "PAID" : po.status;

        await client.query(
          `UPDATE purchase_orders SET paid_amount = $1, status = $2 WHERE id = $3 AND tenant_id = $4`,
          [newPaid, newStatus, id, tenantId]
        );
        await client.query(
          `UPDATE suppliers SET amount_owed = GREATEST(0, amount_owed - $1) WHERE id = $2 AND tenant_id = $3`,
          [applied, po.supplier_id, tenantId]
        );

        await recordAuditLog(client, {
          tenantId,
          userName: session.name,
          action: "SUPPLIER_PAID",
          details: `Malipo ya msambazaji ${po.supplier_name} (${po.order_number}): TZS ${applied.toLocaleString()}`,
          ipAddress: getClientIp(req),
        });
        return { status: 200 as const };
      }

      return { error: "Kitendo hakitambuliki.", status: 400 as const };
    });

    if ("error" in res) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kusasisha oda ya mzigo." },
      { status: 500 }
    );
  }
}
