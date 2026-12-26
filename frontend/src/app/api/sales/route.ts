import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import {
  computeTaxBreakdown,
  extractIdempotencyKey,
  hashIdempotencyPayload,
  lookupIdempotencyRecord,
  nextSequentialNumber,
  saveIdempotencyRecord,
} from "@/lib/erp";
import { buildEatIsoTimestamp, getEatDateStr } from "@/lib/timezone";
import { safeNonNegativeNumber, safePositiveInt, sanitizeText } from "@/lib/validate";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const itemsRaw = Array.isArray(body?.items) ? body.items.slice(0, 200) : [];
    if (itemsRaw.length === 0) {
      return NextResponse.json({ error: "Kikapu cha mauzo hakina bidhaa." }, { status: 400 });
    }

    const tenantId = session.effectiveTenantId;
    const clientIp = getClientIp(req);
    const paymentMethod = String(body?.paymentMethod || "CASH").toUpperCase().slice(0, 32);
    const customerName = body?.customerName ? sanitizeText(body.customerName, 140) : null;
    const customerPhone = body?.customerPhone ? sanitizeText(body.customerPhone, 40) : null;
    const requestedDiscount = safeNonNegativeNumber(body?.discount, 0);
    const applyTax = Boolean(body?.applyTax);
    const businessDate = String(body?.businessDate || getEatDateStr(0)).slice(0, 10);
    const idempotencyKey = extractIdempotencyKey(req, body);
    const reqHash = hashIdempotencyPayload(body);

    const result = await withTenantDb(tenantId, async (client) => {
      if (idempotencyKey) {
        const cached = await lookupIdempotencyRecord(
          client,
          tenantId,
          idempotencyKey,
          "POST:/api/sales",
          reqHash
        );
        if (cached.hit) {
          return {
            replayed: true as const,
            status: cached.statusCode,
            payload: cached.responseJson,
          };
        }
      }
      const bizRes = await client.query<{ tax_rate: number }>(
        `SELECT tax_rate FROM businesses WHERE id = $1`,
        [tenantId]
      );
      const bizTaxRate = Number(bizRes.rows[0]?.tax_rate ?? 0);

      let branchId = String(body?.branchId || session.branchId || "").trim();
      const brCheck = await client.query<{ id: string }>(
        `SELECT id FROM branches WHERE tenant_id = $1 AND id = $2`,
        [tenantId, branchId]
      );
      if (brCheck.rows.length === 0) {
        const mainBr = await client.query<{ id: string }>(
          `SELECT id FROM branches WHERE tenant_id = $1 ORDER BY is_main DESC, created_at ASC LIMIT 1`,
          [tenantId]
        );
        branchId = mainBr.rows[0]?.id || "";
      }

      const resolvedItems: {
        productId: string;
        productName: string;
        quantity: number;
        price: number;
        total: number;
        buyingPrice: number;
        newStock: number;
        minStock: number;
      }[] = [];

      let subtotal = 0;
      for (const raw of itemsRaw) {
        const prodId = String(raw?.productId || raw?.product?.id || "").trim();
        const qty = safePositiveInt(raw?.quantity, 0, 100_000);
        if (!prodId || qty <= 0) {
          return { error: "Bidhaa au idadi batili kwenye mauzo.", status: 400 as const };
        }

        const prodRes = await client.query<{
          id: string;
          name: string;
          selling_price: number;
          buying_price: number;
          stock_quantity: number;
          min_stock: number;
        }>(
          `SELECT id, name, selling_price, buying_price, stock_quantity, min_stock
           FROM products
           WHERE id = $1 AND tenant_id = $2 AND COALESCE(is_deleted, FALSE) = FALSE
           FOR UPDATE`,
          [prodId, tenantId]
        );

        const prod = prodRes.rows[0];
        if (!prod) {
          return { error: "Moja ya bidhaa haikupatikana kwenye stoo.", status: 404 as const };
        }
        if (prod.stock_quantity < qty) {
          return {
            error: `Stoo ya "${prod.name}" haitoshi (${prod.stock_quantity} zipo, unauza ${qty}).`,
            status: 400 as const,
          };
        }

        // Authoritative price check: clamp item discount safely against selling_price
        const itemDiscount = Math.min(
          Number(prod.selling_price),
          safeNonNegativeNumber(raw?.discount, 0)
        );
        const unitPrice = Math.max(0, Number(prod.selling_price) - itemDiscount);
        const lineTotal = unitPrice * qty;
        subtotal += lineTotal;

        const newStock = prod.stock_quantity - qty;
        resolvedItems.push({
          productId: prod.id,
          productName: prod.name,
          quantity: qty,
          price: unitPrice,
          total: lineTotal,
          buyingPrice: Number(prod.buying_price || 0),
          newStock,
          minStock: Number(prod.min_stock ?? 5),
        });
      }

      const { discount, tax, total } = computeTaxBreakdown(
        subtotal,
        requestedDiscount,
        bizTaxRate,
        applyTax
      );
      const paidRaw =
        body?.paidAmount !== undefined ? safeNonNegativeNumber(body.paidAmount, total) : total;
      const paidAmount = Math.min(total, paidRaw);
      const balance = Math.max(0, total - paidAmount);

      const saleId = `sale-${randomUUID().slice(0, 12)}`;
      const saleNumber = await nextSequentialNumber(client, tenantId, "CREST", businessDate);
      const createdAtIso = buildEatIsoTimestamp(businessDate);

      let customerId: string | null = null;
      if (customerName || customerPhone) {
        const cSearch = await client.query<{ id: string }>(
          `SELECT id FROM customers
           WHERE tenant_id = $1 AND (($2 <> '' AND phone = $2) OR LOWER(name) = LOWER($3))
           LIMIT 1`,
          [tenantId, customerPhone || "", customerName || ""]
        );
        if (cSearch.rows[0]) {
          customerId = cSearch.rows[0].id;
          await client.query(
            `UPDATE customers
             SET total_spent = total_spent + $1,
                 debt_balance = debt_balance + $2,
                 loyalty_points = loyalty_points + $3,
                 last_purchase_date = $4
             WHERE id = $5 AND tenant_id = $6`,
            [paidAmount, balance, Math.floor(total / 1000), businessDate, customerId, tenantId]
          );
        } else if (balance > 0 && customerName) {
          customerId = `cust-${randomUUID().slice(0, 12)}`;
          await client.query(
            `INSERT INTO customers (id, tenant_id, name, phone, total_spent, debt_balance, loyalty_points, last_purchase_date)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              customerId,
              tenantId,
              customerName,
              customerPhone || "",
              paidAmount,
              balance,
              Math.floor(total / 1000),
              businessDate,
            ]
          );
        }
      }

      await client.query(
        `INSERT INTO sales (
           id, tenant_id, branch_id, sale_number, subtotal, tax, discount, total,
           paid_amount, balance, payment_method, customer_id, customer_name, customer_phone,
           cashier_name, status, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'COMPLETED', $16::timestamptz)`,
        [
          saleId,
          tenantId,
          branchId || null,
          saleNumber,
          subtotal,
          tax,
          discount,
          total,
          paidAmount,
          balance,
          paymentMethod,
          customerId,
          customerName,
          customerPhone,
          session.name,
          createdAtIso,
        ]
      );

      for (const item of resolvedItems) {
        await client.query(
          `INSERT INTO sale_items (id, tenant_id, sale_id, product_id, product_name, quantity, price, total)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            `si-${randomUUID().slice(0, 12)}`,
            tenantId,
            saleId,
            item.productId,
            item.productName,
            item.quantity,
            item.price,
            item.total,
          ]
        );

        await client.query(
          `UPDATE products SET stock_quantity = $1 WHERE id = $2 AND tenant_id = $3`,
          [item.newStock, item.productId, tenantId]
        );

        await client.query(
          `INSERT INTO stock_movements (
             id, tenant_id, branch_id, product_id, product_name, type, quantity,
             reason, unit_cost, total_value, recorded_by, notes
           ) VALUES ($1, $2, $3, $4, $5, 'OUT', $6, 'POS_SALE', $7, $8, $9, $10)`,
          [
            `mov-${randomUUID().slice(0, 12)}`,
            tenantId,
            branchId || null,
            item.productId,
            item.productName,
            item.quantity,
            item.buyingPrice,
            item.quantity * item.buyingPrice,
            session.name,
            `Mauzo ${saleNumber}`,
          ]
        );

        if (item.newStock <= item.minStock) {
          await client.query(
            `INSERT INTO notifications (id, tenant_id, title, message, type, read, action_url)
             VALUES ($1, $2, $3, $4, 'STOCK', FALSE, 'inventory')`,
            [
              `ntf-${randomUUID()}`,
              tenantId,
              `Stoo Inakaribia Kuisha: ${item.productName}`,
              `Idadi iliyobaki ni ${item.newStock} (kiwango cha chini ni ${item.minStock}).`,
            ]
          );
        }
      }

      if (paymentMethod === "CASH" && paidAmount > 0 && branchId) {
        const regId = `${tenantId}:${branchId}:${businessDate}`;
        await client.query(
          `INSERT INTO cash_registers (id, tenant_id, branch_id, business_date, opening_balance, cash_sales, is_open, opened_at)
           VALUES ($1, $2, $3, $4, 0, $5, TRUE, $6)
           ON CONFLICT (id) DO UPDATE SET
             cash_sales = cash_registers.cash_sales + $5,
             updated_at = NOW()`,
          [regId, tenantId, branchId, businessDate, paidAmount, `${businessDate} 08:00`]
        );
      }

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "SALE_COMPLETED",
        details: `Mauzo ${saleNumber}: TZS ${total.toLocaleString()} (${paymentMethod})`,
        ipAddress: clientIp,
      });

      const saleObj = {
        id: saleId,
        tenantId,
        branchId,
        saleNumber,
        items: resolvedItems.map((i) => ({
          productId: i.productId,
          productName: i.productName,
          quantity: i.quantity,
          price: i.price,
          total: i.total,
        })),
        subtotal,
        tax,
        discount,
        total,
        paidAmount,
        balance,
        paymentMethod,
        customerName: customerName || undefined,
        customerPhone: customerPhone || undefined,
        cashierName: session.name,
        createdAt: createdAtIso,
        status: "COMPLETED" as const,
      };

      if (idempotencyKey) {
        await saveIdempotencyRecord(client, {
          tenantId,
          idempotencyKey,
          routeKey: "POST:/api/sales",
          requestHash: reqHash,
          statusCode: 201,
          responseJson: { success: true, sale: saleObj },
        });
      }

      return {
        status: 201 as const,
        sale: saleObj,
      };
    });

    if ("replayed" in result) {
      return NextResponse.json(result.payload, { status: result.status });
    }
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true, sale: result.sale }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kukamilisha mauzo." },
      { status: 500 }
    );
  }
}
