import { randomUUID } from "crypto";
import { Router, type Request, type Response } from "express";
import { withTenantTransaction } from "../db";
import {
  extractIdempotencyKey,
  getEatDateStr,
  hashIdempotencyPayload,
  lookupIdempotencyRecord,
  nextSequentialNumber,
  recordAuditLog,
  safePositiveInt,
  sanitizeText,
  saveIdempotencyRecord,
  type SequencePrefix,
} from "../erpCore";
import { requireServiceAuth } from "../middleware/auth";

export const erpRouter = Router();
erpRouter.use(requireServiceAuth);

const TRANSFER_ROLES = new Set(["OWNER", "MANAGER", "STOREKEEPER", "SUPER_ADMIN"]);
const REPORT_ROLES = new Set(["OWNER", "MANAGER", "ACCOUNTANT", "SUPER_ADMIN"]);

erpRouter.get("/transfers", async (req: Request, res: Response) => {
  try {
    const id = req.serviceIdentity!;
    const transfers = await withTenantTransaction(id.tenantId, async (client) => {
      const trRes = await client.query<{
        id: string;
        tenant_id: string;
        transfer_number: string;
        from_branch_id: string;
        to_branch_id: string;
        from_branch_name: string;
        to_branch_name: string;
        status: string;
        notes: string | null;
        requested_by: string;
        received_by: string | null;
        created_at: Date;
        received_at: Date | null;
      }>(
        `SELECT id, tenant_id, transfer_number, from_branch_id, to_branch_id,
                from_branch_name, to_branch_name, status, notes, requested_by,
                received_by, created_at, received_at
         FROM stock_transfers
         WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 100`,
        [id.tenantId]
      );

      const ids = trRes.rows.map((r) => r.id);
      const itemMap = new Map<
        string,
        { productId: string; productName: string; sku: string; quantity: number; unitCost: number }[]
      >();
      if (ids.length > 0) {
        const itRes = await client.query<{
          transfer_id: string;
          product_id: string;
          product_name: string;
          sku: string;
          quantity: number;
          unit_cost: number;
        }>(
          `SELECT transfer_id, product_id, product_name, sku, quantity, unit_cost
           FROM stock_transfer_items
           WHERE tenant_id = $1 AND transfer_id = ANY($2)`,
          [id.tenantId, ids]
        );
        for (const it of itRes.rows) {
          const arr = itemMap.get(it.transfer_id) || [];
          arr.push({
            productId: it.product_id,
            productName: it.product_name,
            sku: it.sku,
            quantity: Number(it.quantity),
            unitCost: Number(it.unit_cost),
          });
          itemMap.set(it.transfer_id, arr);
        }
      }

      return trRes.rows.map((t) => ({
        id: t.id,
        tenantId: t.tenant_id,
        transferNumber: t.transfer_number,
        fromBranchId: t.from_branch_id,
        toBranchId: t.to_branch_id,
        fromBranchName: t.from_branch_name,
        toBranchName: t.to_branch_name,
        status: t.status,
        notes: t.notes || undefined,
        requestedBy: t.requested_by,
        receivedBy: t.received_by || undefined,
        items: itemMap.get(t.id) || [],
        createdAt: t.created_at instanceof Date ? t.created_at.toISOString() : String(t.created_at),
        receivedAt: t.received_at instanceof Date ? t.received_at.toISOString() : undefined,
      }));
    });

    res.json({ success: true, transfers });
  } catch {
    res.status(500).json({ error: "Imeshindikana kupakia uhamisho wa stoo." });
  }
});

erpRouter.post("/transfers", async (req: Request, res: Response) => {
  try {
    const id = req.serviceIdentity!;
    if (!TRANSFER_ROLES.has(id.role)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const fromBranchId = String(body.fromBranchId || "").trim();
    const toBranchId = String(body.toBranchId || "").trim();
    const notes = body.notes ? sanitizeText(body.notes, 400) : null;
    const rawItems = Array.isArray(body.items)
      ? body.items
      : body.productId
      ? [{ productId: body.productId, quantity: body.quantity }]
      : [];

    if (!fromBranchId || !toBranchId || fromBranchId === toBranchId || rawItems.length === 0) {
      res.status(400).json({
        error: "Chagua tawi la kutuma, tawi la kupokea tofauti, na bidhaa angalau moja.",
      });
      return;
    }

    const idempotencyKey = extractIdempotencyKey(req, body);
    const reqHash = hashIdempotencyPayload(body);

    const outcome = await withTenantTransaction(id.tenantId, async (client) => {
      if (idempotencyKey) {
        const cached = await lookupIdempotencyRecord(
          client,
          id.tenantId,
          idempotencyKey,
          "POST:/api/transfers",
          reqHash
        );
        if (cached.hit) {
          return { status: cached.statusCode, payload: cached.responseJson };
        }
      }

      const branchesQ = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM branches WHERE tenant_id = $1 AND id = ANY($2)`,
        [id.tenantId, [fromBranchId, toBranchId]]
      );
      const fromBr = branchesQ.rows.find((b) => b.id === fromBranchId);
      const toBr = branchesQ.rows.find((b) => b.id === toBranchId);
      if (!fromBr || !toBr) {
        return { status: 404, payload: { error: "Moja ya matawi halikupatikana." } };
      }

      const items: {
        productId: string;
        productName: string;
        sku: string;
        quantity: number;
        unitCost: number;
      }[] = [];

      for (const raw of rawItems.slice(0, 50) as Array<{ productId?: unknown; quantity?: unknown }>) {
        const productId = String(raw?.productId || "").trim();
        const quantity = safePositiveInt(raw?.quantity, 0, 100_000);
        if (!productId || quantity <= 0) {
          return { status: 400, payload: { error: "Bidhaa au idadi batili." } };
        }

        const pQ = await client.query<{
          id: string;
          name: string;
          sku: string;
          buying_price: number;
          stock_quantity: number;
        }>(
          `SELECT id, name, sku, buying_price, stock_quantity
           FROM products
           WHERE id = $1 AND tenant_id = $2 AND COALESCE(is_deleted, FALSE) = FALSE
           FOR UPDATE`,
          [productId, id.tenantId]
        );
        const prod = pQ.rows[0];
        if (!prod) {
          return { status: 404, payload: { error: "Bidhaa haikupatikana." } };
        }
        if (prod.stock_quantity < quantity) {
          return {
            status: 400,
            payload: { error: `Stoo ya "${prod.name}" haitoshi (${prod.stock_quantity} zipo).` },
          };
        }

        await client.query(
          `UPDATE products SET stock_quantity = stock_quantity - $1 WHERE id = $2 AND tenant_id = $3`,
          [quantity, prod.id, id.tenantId]
        );

        items.push({
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          quantity,
          unitCost: Number(prod.buying_price || 0),
        });
      }

      const transferId = `tr-${randomUUID().slice(0, 12)}`;
      const transferNumber = await nextSequentialNumber(
        client,
        id.tenantId,
        "TR",
        getEatDateStr(0)
      );

      await client.query(
        `INSERT INTO stock_transfers (
           id, tenant_id, transfer_number, from_branch_id, to_branch_id,
           from_branch_name, to_branch_name, status, notes, requested_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'IN_TRANSIT', $8, $9)`,
        [
          transferId,
          id.tenantId,
          transferNumber,
          fromBr.id,
          toBr.id,
          fromBr.name,
          toBr.name,
          notes,
          id.userName,
        ]
      );

      for (const ti of items) {
        await client.query(
          `INSERT INTO stock_transfer_items (
             id, tenant_id, transfer_id, product_id, product_name, sku, quantity, unit_cost
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            `tri-${randomUUID().slice(0, 12)}`,
            id.tenantId,
            transferId,
            ti.productId,
            ti.productName,
            ti.sku,
            ti.quantity,
            ti.unitCost,
          ]
        );

        await client.query(
          `INSERT INTO stock_movements (
             id, tenant_id, branch_id, product_id, product_name, type, quantity,
             reason, unit_cost, total_value, recorded_by, notes
           ) VALUES ($1, $2, $3, $4, $5, 'OUT', $6, 'TRANSFER_OUT', $7, $8, $9, $10)`,
          [
            `mov-${randomUUID().slice(0, 12)}`,
            id.tenantId,
            fromBr.id,
            ti.productId,
            ti.productName,
            ti.quantity,
            ti.unitCost,
            ti.quantity * ti.unitCost,
            id.userName,
            `${transferNumber}: Kutoka ${fromBr.name} -> ${toBr.name}`,
          ]
        );
      }

      await recordAuditLog(client, {
        tenantId: id.tenantId,
        userName: id.userName,
        action: "STOCK_TRANSFER_CREATED",
        details: `${transferNumber}: ${items.length} item(s) ${fromBr.name} -> ${toBr.name}`,
        ipAddress: id.clientIp,
      });

      const payload = {
        success: true,
        transfer: {
          id: transferId,
          tenantId: id.tenantId,
          transferNumber,
          fromBranchId: fromBr.id,
          toBranchId: toBr.id,
          fromBranchName: fromBr.name,
          toBranchName: toBr.name,
          status: "IN_TRANSIT",
          notes: notes || undefined,
          requestedBy: id.userName,
          items,
          createdAt: new Date().toISOString(),
        },
      };

      if (idempotencyKey) {
        await saveIdempotencyRecord(client, {
          tenantId: id.tenantId,
          idempotencyKey,
          routeKey: "POST:/api/transfers",
          requestHash: reqHash,
          statusCode: 201,
          responseJson: payload,
        });
      }

      return { status: 201, payload };
    });

    res.status(outcome.status).json(outcome.payload);
  } catch {
    res.status(500).json({ error: "Imeshindikana kuanzisha uhamisho wa mzigo." });
  }
});

erpRouter.patch("/transfers", async (req: Request, res: Response) => {
  try {
    const id = req.serviceIdentity!;
    if (!TRANSFER_ROLES.has(id.role)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const transferId = String(body.transferId || body.id || "").trim();
    const action = body.action === "cancel" ? "cancel" : "receive";
    if (!transferId) {
      res.status(400).json({ error: "Transfer ID inahitajika." });
      return;
    }

    const idempotencyKey = extractIdempotencyKey(req, body);
    const reqHash = hashIdempotencyPayload(body);

    const outcome = await withTenantTransaction(id.tenantId, async (client) => {
      if (idempotencyKey) {
        const cached = await lookupIdempotencyRecord(
          client,
          id.tenantId,
          idempotencyKey,
          "PATCH:/api/transfers",
          reqHash
        );
        if (cached.hit) {
          return { status: cached.statusCode, payload: cached.responseJson };
        }
      }

      const trQ = await client.query<{
        id: string;
        transfer_number: string;
        from_branch_id: string;
        to_branch_id: string;
        from_branch_name: string;
        to_branch_name: string;
        status: string;
      }>(
        `SELECT id, transfer_number, from_branch_id, to_branch_id,
                from_branch_name, to_branch_name, status
         FROM stock_transfers WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [transferId, id.tenantId]
      );

      const tr = trQ.rows[0];
      if (!tr) return { status: 404, payload: { error: "Uhamisho haujapatikana." } };
      if (tr.status !== "IN_TRANSIT") {
        return {
          status: 409,
          payload: { error: `Uhamisho tayari umekamilika au kusitishwa (${tr.status}).` },
        };
      }

      const itemsQ = await client.query<{
        product_id: string;
        product_name: string;
        sku: string;
        quantity: number;
        unit_cost: number;
      }>(
        `SELECT product_id, product_name, sku, quantity, unit_cost
         FROM stock_transfer_items WHERE transfer_id = $1 AND tenant_id = $2`,
        [tr.id, id.tenantId]
      );

      for (const item of itemsQ.rows) {
        if (action === "cancel") {
          await client.query(
            `UPDATE products SET stock_quantity = stock_quantity + $1 WHERE id = $2 AND tenant_id = $3`,
            [item.quantity, item.product_id, id.tenantId]
          );
          await client.query(
            `INSERT INTO stock_movements (
               id, tenant_id, branch_id, product_id, product_name, type, quantity,
               reason, unit_cost, total_value, recorded_by, notes
             ) VALUES ($1, $2, $3, $4, $5, 'IN', $6, 'TRANSFER_CANCEL_RETURN', $7, $8, $9, $10)`,
            [
              `mov-${randomUUID().slice(0, 12)}`,
              id.tenantId,
              tr.from_branch_id,
              item.product_id,
              item.product_name,
              item.quantity,
              item.unit_cost,
              item.quantity * item.unit_cost,
              id.userName,
              `Kurejesha ${tr.transfer_number} (${tr.from_branch_name})`,
            ]
          );
        } else {
          const destProdQ = await client.query<{ id: string }>(
            `SELECT id FROM products
             WHERE tenant_id = $1 AND branch_id = $2
               AND LOWER(sku) = LOWER($3)
               AND COALESCE(is_deleted, FALSE) = FALSE
             LIMIT 1 FOR UPDATE`,
            [id.tenantId, tr.to_branch_id, item.sku]
          );

          let destProductId = destProdQ.rows[0]?.id;
          if (destProductId) {
            await client.query(
              `UPDATE products SET stock_quantity = stock_quantity + $1 WHERE id = $2 AND tenant_id = $3`,
              [item.quantity, destProductId, id.tenantId]
            );
          } else {
            const srcQ = await client.query<{
              barcode: string | null;
              category: string | null;
              brand: string | null;
              buying_price: number;
              selling_price: number;
              wholesale_price: number | null;
              min_stock: number;
              max_stock: number | null;
              unit: string | null;
              image_url: string | null;
            }>(
              `SELECT barcode, category, brand, buying_price, selling_price, wholesale_price,
                      min_stock, max_stock, unit, image_url
               FROM products WHERE id = $1 AND tenant_id = $2`,
              [item.product_id, id.tenantId]
            );
            const src = srcQ.rows[0];
            destProductId = `prod-${randomUUID().slice(0, 12)}`;
            await client.query(
              `INSERT INTO products (
                 id, tenant_id, branch_id, name, sku, barcode, category, brand,
                 buying_price, selling_price, wholesale_price, stock_quantity,
                 min_stock, max_stock, unit, image_url
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
              [
                destProductId,
                id.tenantId,
                tr.to_branch_id,
                item.product_name,
                item.sku,
                src?.barcode || "",
                src?.category || "General",
                src?.brand || "General",
                Number(src?.buying_price ?? item.unit_cost),
                Number(src?.selling_price ?? item.unit_cost),
                Number(src?.wholesale_price ?? item.unit_cost),
                item.quantity,
                Number(src?.min_stock ?? 5),
                Number(src?.max_stock ?? 500),
                src?.unit || "Pcs",
                src?.image_url || null,
              ]
            );
          }

          await client.query(
            `INSERT INTO stock_movements (
               id, tenant_id, branch_id, product_id, product_name, type, quantity,
               reason, unit_cost, total_value, recorded_by, notes
             ) VALUES ($1, $2, $3, $4, $5, 'IN', $6, 'TRANSFER_IN', $7, $8, $9, $10)`,
            [
              `mov-${randomUUID().slice(0, 12)}`,
              id.tenantId,
              tr.to_branch_id,
              destProductId,
              item.product_name,
              item.quantity,
              item.unit_cost,
              item.quantity * item.unit_cost,
              id.userName,
              `Imepokelewa ${tr.transfer_number} kutoka ${tr.from_branch_name}`,
            ]
          );
        }
      }

      const nextStatus = action === "cancel" ? "CANCELLED" : "RECEIVED";
      await client.query(
        `UPDATE stock_transfers
         SET status = $1,
             received_by = CASE WHEN $1 = 'RECEIVED' THEN $2 ELSE received_by END,
             received_at = CASE WHEN $1 = 'RECEIVED' THEN NOW() ELSE received_at END
         WHERE id = $3 AND tenant_id = $4`,
        [nextStatus, id.userName, tr.id, id.tenantId]
      );

      await recordAuditLog(client, {
        tenantId: id.tenantId,
        userName: id.userName,
        action: nextStatus === "RECEIVED" ? "STOCK_TRANSFER_RECEIVED" : "STOCK_TRANSFER_CANCELLED",
        details: `${tr.transfer_number} (${tr.from_branch_name} -> ${tr.to_branch_name}) -> ${nextStatus}`,
        ipAddress: id.clientIp,
      });

      const payload = { success: true, status: nextStatus, transferId: tr.id };
      if (idempotencyKey) {
        await saveIdempotencyRecord(client, {
          tenantId: id.tenantId,
          idempotencyKey,
          routeKey: "PATCH:/api/transfers",
          requestHash: reqHash,
          statusCode: 200,
          responseJson: payload,
        });
      }
      return { status: 200, payload };
    });

    res.status(outcome.status).json(outcome.payload);
  } catch {
    res.status(500).json({ error: "Imeshindikana kusasisha uhamisho wa mzigo." });
  }
});

erpRouter.get("/reports/fiscal-summary", async (req: Request, res: Response) => {
  try {
    const id = req.serviceIdentity!;
    if (!REPORT_ROLES.has(id.role)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    const branchId = String(req.query.branchId || "").trim();
    const summary = await withTenantTransaction(id.tenantId, async (client) => {
      const salesAgg = await client.query<{
        sales_count: number;
        gross_revenue: number;
        subtotal_amount: number;
        tax_collected: number;
        discount_total: number;
        cash_collected: number;
      }>(
        `SELECT
           COUNT(*)::int AS sales_count,
           COALESCE(SUM(total), 0)::float8 AS gross_revenue,
           COALESCE(SUM(subtotal), 0)::float8 AS subtotal_amount,
           COALESCE(SUM(tax), 0)::float8 AS tax_collected,
           COALESCE(SUM(discount), 0)::float8 AS discount_total,
           COALESCE(SUM(paid_amount) FILTER (WHERE payment_method = 'CASH'), 0)::float8 AS cash_collected
         FROM sales
         WHERE tenant_id = $1
           AND status <> 'REFUNDED'
           AND ($2 = '' OR branch_id = $2)`,
        [id.tenantId, branchId]
      );

      const expAgg = await client.query<{ expenses_total: number }>(
        `SELECT COALESCE(SUM(amount), 0)::float8 AS expenses_total
         FROM expenses
         WHERE tenant_id = $1 AND ($2 = '' OR branch_id = $2)`,
        [id.tenantId, branchId]
      );

      const stockAgg = await client.query<{
        sku_count: number;
        total_units: number;
        stock_value: number;
      }>(
        `SELECT
           COUNT(*)::int AS sku_count,
           COALESCE(SUM(stock_quantity), 0)::int AS total_units,
           COALESCE(SUM(stock_quantity * buying_price), 0)::float8 AS stock_value
         FROM products
         WHERE tenant_id = $1
           AND COALESCE(is_deleted, FALSE) = FALSE
           AND ($2 = '' OR branch_id = $2)`,
        [id.tenantId, branchId]
      );

      const s = salesAgg.rows[0];
      const e = expAgg.rows[0];
      const p = stockAgg.rows[0];
      return {
        branchScope: branchId || "ALL",
        salesCount: Number(s?.sales_count || 0),
        grossRevenue: Number(s?.gross_revenue || 0),
        subtotalAmount: Number(s?.subtotal_amount || 0),
        taxCollected: Number(s?.tax_collected || 0),
        discountTotal: Number(s?.discount_total || 0),
        cashCollected: Number(s?.cash_collected || 0),
        expensesTotal: Number(e?.expenses_total || 0),
        skuCount: Number(p?.sku_count || 0),
        totalStockUnits: Number(p?.total_units || 0),
        inventoryCostValue: Number(p?.stock_value || 0),
      };
    });

    res.json({ success: true, summary });
  } catch {
    res.status(500).json({ error: "Imeshindikana kupakua muhtasari wa ripoti." });
  }
});

erpRouter.post("/sequences/next", async (req: Request, res: Response) => {
  try {
    const id = req.serviceIdentity!;
    const body = (req.body || {}) as { prefix?: string; businessDate?: string };
    const rawPrefix = String(body.prefix || "CREST").toUpperCase();
    const prefix: SequencePrefix =
      rawPrefix === "PO" || rawPrefix === "TR" ? rawPrefix : "CREST";

    const number = await withTenantTransaction(id.tenantId, (client) =>
      nextSequentialNumber(client, id.tenantId, prefix, body.businessDate)
    );
    res.json({ success: true, number });
  } catch {
    res.status(500).json({ error: "Imeshindikana kuzalisha namba ya mfuatano." });
  }
});
