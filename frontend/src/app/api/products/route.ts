import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSession, getClientIp, isRoleAllowed } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit";
import { withTenantDb } from "@/lib/db";
import {
  safeImageUrl,
  safeNonNegativeInt,
  safeNonNegativeNumber,
  sanitizeText,
} from "@/lib/validate";

const MANAGE_ROLES = ["OWNER", "MANAGER", "STOREKEEPER", "ACCOUNTANT", "SUPER_ADMIN"] as const;

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthenticatedSession(req);
    if (!session || !session.effectiveTenantId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isRoleAllowed(session.role, [...MANAGE_ROLES])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const name = sanitizeText(body?.name, 160);
    if (!name) {
      return NextResponse.json({ error: "Jina la bidhaa linahitajika." }, { status: 400 });
    }

    const tenantId = session.effectiveTenantId;
    const branchId = String(body?.branchId || session.branchId || "").trim() || null;
    const id = `prod-${randomUUID().slice(0, 12)}`;
    const sku = sanitizeText(body?.sku || `SKU-${Date.now().toString().slice(-6)}`, 80);
    const barcode = sanitizeText(body?.barcode, 80);
    const category = sanitizeText(body?.category || "General", 80) || "General";
    const brand = sanitizeText(body?.brand, 80);
    const buyingPrice = safeNonNegativeNumber(body?.buyingPrice, 0);
    const sellingPrice = safeNonNegativeNumber(body?.sellingPrice, 0);
    const wholesalePrice = safeNonNegativeNumber(body?.wholesalePrice, 0);
    const stockQuantity = safeNonNegativeInt(body?.stockQuantity, 0);
    const minStock = safeNonNegativeInt(body?.minStock, 5);
    const maxStock = Math.max(minStock, safeNonNegativeInt(body?.maxStock, 100));
    const unit = sanitizeText(body?.unit || "Pcs", 30) || "Pcs";
    const supplierId = body?.supplierId ? sanitizeText(body.supplierId, 80) : null;
    const expiryDate = body?.expiryDate ? sanitizeText(body.expiryDate, 40) : null;
    const imageUrl = body?.image ? safeImageUrl(body.image, tenantId) : null;

    await withTenantDb(tenantId, async (client) => {
      let validBranchId = branchId;
      if (validBranchId) {
        const bCheck = await client.query(
          `SELECT id FROM branches WHERE id = $1 AND tenant_id = $2`,
          [validBranchId, tenantId]
        );
        if (bCheck.rows.length === 0) validBranchId = null;
      }
      if (!validBranchId) {
        const firstBranch = await client.query<{ id: string }>(
          `SELECT id FROM branches WHERE tenant_id = $1 ORDER BY is_main DESC, created_at ASC LIMIT 1`,
          [tenantId]
        );
        validBranchId = firstBranch.rows[0]?.id || null;
      }

      await client.query(
        `INSERT INTO products (
           id, tenant_id, branch_id, name, sku, barcode, category, brand,
           buying_price, selling_price, wholesale_price, stock_quantity,
           min_stock, max_stock, unit, supplier_id, expiry_date, image_url, is_deleted
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, FALSE)`,
        [
          id,
          tenantId,
          validBranchId,
          name,
          sku,
          barcode,
          category,
          brand,
          buyingPrice,
          sellingPrice,
          wholesalePrice,
          stockQuantity,
          minStock,
          maxStock,
          unit,
          supplierId,
          expiryDate,
          imageUrl,
        ]
      );

      if (stockQuantity > 0) {
        await client.query(
          `INSERT INTO stock_movements (
             id, tenant_id, branch_id, product_id, product_name, type, quantity,
             reason, unit_cost, total_value, recorded_by, notes
           ) VALUES ($1, $2, $3, $4, $5, 'IN', $6, 'INITIAL_STOCK', $7, $8, $9, 'Mzigo wa awali wa bidhaa mpya')`,
          [
            `mov-${randomUUID().slice(0, 12)}`,
            tenantId,
            validBranchId,
            id,
            name,
            stockQuantity,
            buyingPrice,
            stockQuantity * buyingPrice,
            session.name,
          ]
        );
      }

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "PRODUCT_ADDED",
        details: `Bidhaa mpya imeongezwa: ${name} (SKU: ${sku}, Stoo: ${stockQuantity})`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json({
      success: true,
      product: {
        id,
        tenantId,
        branchId: branchId || "",
        name,
        sku,
        barcode,
        category,
        brand,
        buyingPrice,
        sellingPrice,
        wholesalePrice,
        stockQuantity,
        minStock,
        maxStock,
        unit,
        supplierId: supplierId || undefined,
        expiryDate: expiryDate || undefined,
        image: imageUrl || undefined,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Imeshindikana kuhifadhi bidhaa." },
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
    if (!isRoleAllowed(session.role, [...MANAGE_ROLES])) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const id = String(body?.id || "").trim();
    if (!id) {
      return NextResponse.json({ error: "Product ID required" }, { status: 400 });
    }

    const tenantId = session.effectiveTenantId;
    const action = String(body?.action || "update");

    if (action === "delete") {
      await withTenantDb(tenantId, async (client) => {
        const ref = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM sale_items WHERE product_id = $1 AND tenant_id = $2`,
          [id, tenantId]
        );
        if ((ref.rows[0]?.cnt || 0) > 0) {
          await client.query(
            `UPDATE products SET is_deleted = TRUE WHERE id = $1 AND tenant_id = $2`,
            [id, tenantId]
          );
        } else {
          await client.query(
            `DELETE FROM products WHERE id = $1 AND tenant_id = $2`,
            [id, tenantId]
          );
        }
        await recordAuditLog(client, {
          tenantId,
          userName: session.name,
          action: "PRODUCT_DELETED",
          details: `Bidhaa ${id} imeondolewa kwenye orodha ya mauzo`,
          ipAddress: getClientIp(req),
        });
      });
      return NextResponse.json({ success: true });
    }

    await withTenantDb(tenantId, async (client) => {
      const upd = await client.query<{ id: string }>(
        `UPDATE products SET
           name = COALESCE($1, name),
           sku = COALESCE($2, sku),
           barcode = COALESCE($3, barcode),
           category = COALESCE($4, category),
           brand = COALESCE($5, brand),
           buying_price = COALESCE($6, buying_price),
           selling_price = COALESCE($7, selling_price),
           wholesale_price = COALESCE($8, wholesale_price),
           stock_quantity = COALESCE($9, stock_quantity),
           min_stock = COALESCE($10, min_stock),
           max_stock = COALESCE($11, max_stock),
           unit = COALESCE($12, unit),
           expiry_date = COALESCE($13, expiry_date),
           image_url = COALESCE($14, image_url)
         WHERE id = $15 AND tenant_id = $16
         RETURNING id`,
        [
          body?.name !== undefined ? sanitizeText(body.name, 160) : null,
          body?.sku !== undefined ? sanitizeText(body.sku, 80) : null,
          body?.barcode !== undefined ? sanitizeText(body.barcode, 80) : null,
          body?.category !== undefined ? sanitizeText(body.category, 80) : null,
          body?.brand !== undefined ? sanitizeText(body.brand, 80) : null,
          body?.buyingPrice !== undefined ? safeNonNegativeNumber(body.buyingPrice, 0) : null,
          body?.sellingPrice !== undefined ? safeNonNegativeNumber(body.sellingPrice, 0) : null,
          body?.wholesalePrice !== undefined ? safeNonNegativeNumber(body.wholesalePrice, 0) : null,
          body?.stockQuantity !== undefined ? safeNonNegativeInt(body.stockQuantity, 0) : null,
          body?.minStock !== undefined ? safeNonNegativeInt(body.minStock, 0) : null,
          body?.maxStock !== undefined ? safeNonNegativeInt(body.maxStock, 0) : null,
          body?.unit !== undefined ? sanitizeText(body.unit, 30) : null,
          body?.expiryDate !== undefined ? sanitizeText(body.expiryDate, 40) : null,
          body?.image !== undefined ? (body.image === "" ? null : safeImageUrl(body.image, tenantId)) : null,
          id,
          tenantId,
        ]
      );

      if ((upd.rowCount || 0) === 0) {
        throw new Error("NOT_FOUND");
      }

      await recordAuditLog(client, {
        tenantId,
        userName: session.name,
        action: "PRODUCT_UPDATED",
        details: `Maelezo ya bidhaa ${id} yamesasishwa`,
        ipAddress: getClientIp(req),
      });
    });

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    if (err instanceof Error && err.message === "NOT_FOUND") {
      return NextResponse.json({ error: "Bidhaa haijapatikana." }, { status: 404 });
    }
    return NextResponse.json(
      { error: "Imeshindikana kusasisha bidhaa." },
      { status: 500 }
    );
  }
}
