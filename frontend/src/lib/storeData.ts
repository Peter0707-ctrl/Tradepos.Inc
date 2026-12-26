import type { PoolClient } from "pg";
import type {
  AppNotification,
  AuditLog,
  Branch,
  Business,
  CashRegister,
  Customer,
  DailyShiftReport,
  DeliveryItem,
  EmployeeAccount,
  Expense,
  OnlineOrder,
  Product,
  PurchaseOrder,
  Sale,
  StockMovement,
  StockTransfer,
  Supplier,
  SupportTicket,
  Warehouse,
} from "@/types";
import type { AppRole } from "./auth";
import { getEatDateStr } from "./timezone";

export interface TenantBootstrapPayload {
  business: Business;
  branches: Branch[];
  products: Product[];
  sales: Sale[];
  customers: Customer[];
  expenses: Expense[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  onlineOrders: OnlineOrder[];
  deliveries: DeliveryItem[];
  warehouses: Warehouse[];
  transfers: StockTransfer[];
  cashRegister: CashRegister;
  notifications: AppNotification[];
  auditLogs: AuditLog[];
  stockMovements: StockMovement[];
  employees: EmployeeAccount[];
  supportTickets: SupportTicket[];
  dailyReports: DailyShiftReport[];
  activeDayLabel: string;
}

const DEFAULT_REGISTER: CashRegister = {
  openingBalance: 0,
  cashSales: 0,
  cashExpenses: 0,
  cashDeposits: 0,
  cashWithdrawals: 0,
  actualCash: 0,
  isOpen: false,
};

export async function loadTenantBootstrapData(
  client: PoolClient,
  params: {
    tenantId: string;
    role: AppRole;
    branchId?: string;
    businessDate?: string;
  }
): Promise<TenantBootstrapPayload | null> {
  const { tenantId, role } = params;
  const businessDate = params.businessDate || getEatDateStr(0);

  const bizRes = await client.query<{
    id: string;
    name: string;
    business_type: string;
    location: string | null;
    currency: string;
    tax_rate: number;
    phone: string | null;
    email: string | null;
    subscription_plan: Business["subscriptionPlan"];
    subscription_status: Business["subscriptionStatus"];
    subscription_expiry: string | null;
  }>(
    `SELECT id, name, business_type, location, currency, tax_rate, phone, email,
            subscription_plan, subscription_status,
            COALESCE(TO_CHAR(subscription_expiry, 'YYYY-MM-DD'), '') AS subscription_expiry
     FROM businesses WHERE id = $1`,
    [tenantId]
  );

  const bizRow = bizRes.rows[0];
  if (!bizRow) return null;

  const branchRes = await client.query<{
    id: string;
    name: string;
    location: string | null;
    is_main: boolean;
    phone: string | null;
  }>(
    `SELECT id, name, location, is_main, phone
     FROM branches WHERE tenant_id = $1 ORDER BY is_main DESC, created_at ASC`,
    [tenantId]
  );

  const branches: Branch[] = branchRes.rows.map((b) => ({
    id: b.id,
    name: b.name,
    location: b.location || "",
    isMain: Boolean(b.is_main),
    phone: b.phone || "",
  }));

  const business: Business = {
    id: bizRow.id,
    name: bizRow.name,
    businessType: bizRow.business_type,
    location: bizRow.location || "",
    currency: bizRow.currency || "TZS",
    taxRate: Number(bizRow.tax_rate ?? 18),
    phone: bizRow.phone || "",
    email: bizRow.email || "",
    subscriptionPlan: bizRow.subscription_plan,
    subscriptionStatus: bizRow.subscription_status,
    subscriptionExpiry: bizRow.subscription_expiry || getEatDateStr(30),
    branches,
  };

  const activeBranchId = params.branchId || branches[0]?.id || "";
  const isCashier = role === "CASHIER";
  const canViewFinance =
    role === "OWNER" ||
    role === "MANAGER" ||
    role === "ACCOUNTANT" ||
    role === "SUPER_ADMIN";
  const canViewStaffAndLogs =
    role === "OWNER" || role === "MANAGER" || role === "SUPER_ADMIN";

  const prodRes = await client.query<{
    id: string;
    tenant_id: string;
    branch_id: string | null;
    name: string;
    sku: string;
    barcode: string | null;
    category: string | null;
    brand: string | null;
    buying_price: number;
    selling_price: number;
    wholesale_price: number;
    stock_quantity: number;
    min_stock: number;
    max_stock: number;
    unit: string | null;
    supplier_id: string | null;
    expiry_date: string | null;
    image_url: string | null;
  }>(
    `SELECT id, tenant_id, branch_id, name, sku, barcode, category, brand,
            buying_price, selling_price, wholesale_price, stock_quantity,
            min_stock, max_stock, unit, supplier_id, expiry_date, image_url
     FROM products
     WHERE tenant_id = $1 AND COALESCE(is_deleted, FALSE) = FALSE
     ORDER BY created_at DESC`,
    [tenantId]
  );

  const products: Product[] = prodRes.rows.map((p) => ({
    id: p.id,
    tenantId: p.tenant_id,
    branchId: p.branch_id || activeBranchId,
    name: p.name,
    sku: p.sku,
    barcode: p.barcode || "",
    category: p.category || "General",
    brand: p.brand || "",
    buyingPrice: isCashier ? 0 : Number(p.buying_price || 0),
    sellingPrice: Number(p.selling_price || 0),
    wholesalePrice: Number(p.wholesale_price || 0),
    stockQuantity: Number(p.stock_quantity || 0),
    minStock: Number(p.min_stock ?? 5),
    maxStock: Number(p.max_stock ?? 100),
    unit: p.unit || "Pcs",
    supplierId: p.supplier_id || undefined,
    expiryDate: p.expiry_date || undefined,
    image: p.image_url || undefined,
  }));

  const salesRes = await client.query<{
    id: string;
    tenant_id: string;
    branch_id: string | null;
    sale_number: string;
    subtotal: number;
    tax: number;
    discount: number;
    total: number;
    paid_amount: number;
    balance: number;
    payment_method: Sale["paymentMethod"];
    customer_name: string | null;
    customer_phone: string | null;
    cashier_name: string | null;
    status: Sale["status"];
    created_at: Date;
  }>(
    `SELECT id, tenant_id, branch_id, sale_number, subtotal, tax, discount, total,
            paid_amount, balance, payment_method, customer_name, customer_phone,
            cashier_name, status, created_at
     FROM sales WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 500`,
    [tenantId]
  );

  const saleIds = salesRes.rows.map((s) => s.id);
  const itemsRes =
    saleIds.length > 0
      ? await client.query<{
          sale_id: string;
          product_id: string;
          product_name: string;
          quantity: number;
          price: number;
          total: number;
        }>(
          `SELECT si.sale_id, si.product_id,
                  COALESCE(NULLIF(si.product_name, ''), p.name, 'Product') AS product_name,
                  si.quantity, si.price, si.total
           FROM sale_items si
           LEFT JOIN products p ON p.id = si.product_id
           WHERE si.tenant_id = $1
             AND si.sale_id = ANY($2)`,
          [tenantId, saleIds]
        )
      : { rows: [] };

  const itemsBySale = new Map<string, Sale["items"]>();
  for (const it of itemsRes.rows) {
    const arr = itemsBySale.get(it.sale_id) || [];
    arr.push({
      productId: it.product_id,
      productName: it.product_name,
      quantity: Number(it.quantity),
      price: Number(it.price),
      total: Number(it.total),
    });
    itemsBySale.set(it.sale_id, arr);
  }

  const sales: Sale[] = salesRes.rows.map((s) => ({
    id: s.id,
    tenantId: s.tenant_id,
    branchId: s.branch_id || activeBranchId,
    saleNumber: s.sale_number,
    items: itemsBySale.get(s.id) || [],
    subtotal: Number(s.subtotal),
    tax: Number(s.tax),
    discount: Number(s.discount),
    total: Number(s.total),
    paidAmount: Number(s.paid_amount),
    balance: Number(s.balance),
    paymentMethod: s.payment_method,
    customerName: s.customer_name || undefined,
    customerPhone: s.customer_phone || undefined,
    cashierName: s.cashier_name || "Cashier",
    createdAt: s.created_at instanceof Date ? s.created_at.toISOString() : String(s.created_at),
    status: s.status,
  }));

  const custRes = await client.query<{
    id: string;
    tenant_id: string;
    name: string;
    phone: string;
    email: string | null;
    address: string | null;
    total_spent: number;
    debt_balance: number;
    loyalty_points: number;
    last_purchase_date: string | null;
  }>(
    `SELECT id, tenant_id, name, phone, email, address, total_spent, debt_balance, loyalty_points, last_purchase_date
     FROM customers WHERE tenant_id = $1 ORDER BY created_at DESC`,
    [tenantId]
  );

  const customers: Customer[] = custRes.rows.map((c) => ({
    id: c.id,
    tenantId: c.tenant_id,
    name: c.name,
    phone: c.phone,
    email: c.email || undefined,
    address: c.address || undefined,
    totalSpent: Number(c.total_spent || 0),
    debtBalance: Number(c.debt_balance || 0),
    loyaltyPoints: Number(c.loyalty_points || 0),
    lastPurchaseDate: c.last_purchase_date || undefined,
  }));

  const expensesRes = await client.query<{
    id: string;
    tenant_id: string;
    branch_id: string | null;
    category: string;
    title: string;
    description: string | null;
    payment_method: string | null;
    amount: number;
    date: string;
    recorded_by: string | null;
    notes: string | null;
  }>(
    `SELECT id, tenant_id, branch_id, category, title, description, payment_method,
            amount, TO_CHAR(date, 'YYYY-MM-DD') AS date, recorded_by, notes
     FROM expenses WHERE tenant_id = $1 ORDER BY date DESC, created_at DESC LIMIT 500`,
    [tenantId]
  );

  const expenses: Expense[] = expensesRes.rows.map((e) => ({
    id: e.id,
    tenantId: e.tenant_id,
    branchId: e.branch_id || activeBranchId,
    category: e.category,
    title: e.title,
    description: e.description || e.title,
    paymentMethod: e.payment_method || "CASH",
    amount: Number(e.amount || 0),
    date: e.date,
    recordedBy: e.recorded_by || "Staff",
    notes: e.notes || undefined,
  }));

  const suppliers: Supplier[] = canViewFinance || role === "STOREKEEPER"
    ? (
        await client.query<{
          id: string;
          tenant_id: string;
          name: string;
          phone: string;
          email: string | null;
          address: string | null;
          total_purchased: number;
          amount_owed: number;
          last_purchase_date: string | null;
        }>(
          `SELECT id, tenant_id, name, phone, email, address, total_purchased, amount_owed, last_purchase_date
           FROM suppliers WHERE tenant_id = $1 ORDER BY created_at DESC`,
          [tenantId]
        )
      ).rows.map((s) => ({
        id: s.id,
        tenantId: s.tenant_id,
        name: s.name,
        phone: s.phone,
        email: s.email || undefined,
        address: s.address || undefined,
        totalPurchased: Number(s.total_purchased || 0),
        amountOwed: Number(s.amount_owed || 0),
        lastPurchaseDate: s.last_purchase_date || undefined,
      }))
    : [];

  const purchaseOrders: PurchaseOrder[] = canViewFinance || role === "STOREKEEPER"
    ? (
        await client.query<{
          id: string;
          tenant_id: string;
          supplier_id: string;
          supplier_name: string;
          order_number: string;
          items_json: PurchaseOrder["items"];
          total_amount: number;
          paid_amount: number;
          status: PurchaseOrder["status"];
          due_date: string;
          created_at: Date;
        }>(
          `SELECT id, tenant_id, supplier_id, supplier_name, order_number, items_json,
                  total_amount, paid_amount, status, due_date, created_at
           FROM purchase_orders WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 300`,
          [tenantId]
        )
      ).rows.map((po) => ({
        id: po.id,
        tenantId: po.tenant_id,
        supplierId: po.supplier_id,
        supplierName: po.supplier_name,
        orderNumber: po.order_number,
        items: Array.isArray(po.items_json) ? po.items_json : [],
        totalAmount: Number(po.total_amount || 0),
        paidAmount: Number(po.paid_amount || 0),
        status: po.status,
        dueDate: po.due_date,
        createdAt: po.created_at instanceof Date ? po.created_at.toISOString() : String(po.created_at),
      }))
    : [];

  const ordersRes = await client.query<{
    id: string;
    tenant_id: string;
    order_number: string;
    customer_name: string;
    phone: string;
    address: string;
    items_json: OnlineOrder["items"];
    total: number;
    delivery_fee: number;
    driver_name: string | null;
    driver_phone: string | null;
    packed_by: string | null;
    issue_notes: string | null;
    status: OnlineOrder["status"];
    created_at: Date;
  }>(
    `SELECT id, tenant_id, order_number, customer_name, phone, address, items_json,
            total, delivery_fee, driver_name, driver_phone, packed_by, issue_notes, status, created_at
     FROM online_orders WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 300`,
    [tenantId]
  );

  const onlineOrders: OnlineOrder[] = ordersRes.rows.map((o) => ({
    id: o.id,
    tenantId: o.tenant_id,
    orderNumber: o.order_number,
    customerName: o.customer_name,
    phone: o.phone,
    address: o.address,
    items: Array.isArray(o.items_json) ? o.items_json : [],
    total: Number(o.total || 0),
    deliveryFee: Number(o.delivery_fee || 0),
    driverName: o.driver_name || undefined,
    driverPhone: o.driver_phone || undefined,
    packedBy: o.packed_by || undefined,
    issueNotes: o.issue_notes || undefined,
    status: o.status,
    createdAt: o.created_at instanceof Date ? o.created_at.toISOString() : String(o.created_at),
  }));

  const deliveriesRes = await client.query<{
    id: string;
    tenant_id: string;
    order_number: string;
    customer_name: string;
    phone: string;
    address: string;
    driver_name: string;
    fee: number;
    status: DeliveryItem["status"];
    created_at: Date;
  }>(
    `SELECT id, tenant_id, order_number, customer_name, phone, address, driver_name, fee, status, created_at
     FROM deliveries WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 300`,
    [tenantId]
  );

  const deliveries: DeliveryItem[] = deliveriesRes.rows.map((d) => ({
    id: d.id,
    tenantId: d.tenant_id,
    orderNumber: d.order_number,
    customerName: d.customer_name,
    phone: d.phone,
    address: d.address,
    driverName: d.driver_name,
    fee: Number(d.fee || 0),
    status: d.status,
    createdAt: d.created_at instanceof Date ? d.created_at.toISOString() : String(d.created_at),
  }));

  const whRes = await client.query<{
    id: string;
    tenant_id: string;
    name: string;
    location: string | null;
    stock_value: number;
    total_items: number;
    manager: string | null;
  }>(
    `SELECT id, tenant_id, name, location, stock_value, total_items, manager
     FROM warehouses WHERE tenant_id = $1 ORDER BY created_at ASC`,
    [tenantId]
  );

  const warehouses: Warehouse[] = whRes.rows.map((w) => ({
    id: w.id,
    tenantId: w.tenant_id,
    name: w.name,
    location: w.location || "",
    stockValue: isCashier ? 0 : Number(w.stock_value || 0),
    totalItems: Number(w.total_items || 0),
    manager: w.manager || "",
  }));

  const regRes = await client.query<{
    opening_balance: number;
    cash_sales: number;
    cash_expenses: number;
    cash_deposits: number;
    cash_withdrawals: number;
    actual_cash: number;
    is_open: boolean;
    opened_at: string | null;
  }>(
    `SELECT opening_balance, cash_sales, cash_expenses, cash_deposits, cash_withdrawals,
            actual_cash, is_open, opened_at
     FROM cash_registers
     WHERE tenant_id = $1 AND branch_id = $2 AND business_date = $3
     LIMIT 1`,
    [tenantId, activeBranchId, businessDate]
  );

  const cashRegister: CashRegister = regRes.rows[0]
    ? {
        openingBalance: Number(regRes.rows[0].opening_balance || 0),
        cashSales: Number(regRes.rows[0].cash_sales || 0),
        cashExpenses: Number(regRes.rows[0].cash_expenses || 0),
        cashDeposits: Number(regRes.rows[0].cash_deposits || 0),
        cashWithdrawals: Number(regRes.rows[0].cash_withdrawals || 0),
        actualCash: Number(regRes.rows[0].actual_cash || 0),
        isOpen: Boolean(regRes.rows[0].is_open),
        openedAt: regRes.rows[0].opened_at || undefined,
      }
    : { ...DEFAULT_REGISTER, openedAt: `${businessDate} 08:00`, isOpen: true };

  const stockMovements: StockMovement[] = (
    await client.query<{
      id: string;
      tenant_id: string;
      branch_id: string | null;
      product_id: string;
      product_name: string;
      type: "IN" | "OUT";
      quantity: number;
      reason: string;
      unit_cost: number | null;
      total_value: number;
      recorded_by: string;
      notes: string | null;
      created_at: Date;
    }>(
      `SELECT id, tenant_id, branch_id, product_id, product_name, type, quantity,
              reason, unit_cost, total_value, recorded_by, notes, created_at
       FROM stock_movements WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 400`,
      [tenantId]
    )
  ).rows.map((m) => ({
    id: m.id,
    tenantId: m.tenant_id,
    branchId: m.branch_id || activeBranchId,
    productId: m.product_id,
    productName: m.product_name,
    type: m.type,
    quantity: Number(m.quantity),
    reason: m.reason,
    unitCost: isCashier ? undefined : m.unit_cost !== null ? Number(m.unit_cost) : undefined,
    totalValue: isCashier ? 0 : Number(m.total_value || 0),
    recordedBy: m.recorded_by,
    notes: m.notes || undefined,
    createdAt: m.created_at instanceof Date ? m.created_at.toISOString() : String(m.created_at),
  }));

  // Staff list: NEVER include password_hash or pin_hash/pin
  const empRes = canViewStaffAndLogs
    ? await client.query<{
        id: string;
        tenant_id: string;
        name: string;
        email: string;
        phone: string;
        avatar_url: string | null;
        role: EmployeeAccount["role"];
        branch_name: string | null;
        status: "Active" | "Suspended";
        last_active: string | null;
        pin_hash: string | null;
      }>(
        `SELECT id, tenant_id, name, email, phone, avatar_url, role, branch_name, status, last_active, pin_hash
         FROM users WHERE tenant_id = $1 ORDER BY created_at ASC`,
        [tenantId]
      )
    : { rows: [] };

  const employees: EmployeeAccount[] = empRes.rows.map((e) => ({
    id: e.id,
    tenantId: e.tenant_id,
    name: e.name,
    email: e.email,
    phone: e.phone,
    // Security rule: never leak plaintext PINs or passwords to browser
    pin: e.pin_hash ? "CONFIGURED" : undefined,
    avatar: e.avatar_url || undefined,
    role: e.role === ("SUPER_ADMIN" as unknown) ? "OWNER" : e.role,
    branch: e.branch_name || branches[0]?.name || "Main Branch",
    status: e.status || "Active",
    lastActive: e.last_active || "Sasa hivi",
  }));

  const notifRes = await client.query<{
    id: string;
    title: string;
    message: string;
    type: AppNotification["type"];
    read: boolean;
    action_url: string | null;
    timestamp: Date;
  }>(
    `SELECT id, title, message, type, read, action_url, timestamp
     FROM notifications WHERE tenant_id = $1 ORDER BY timestamp DESC LIMIT 100`,
    [tenantId]
  );

  const notifications: AppNotification[] = notifRes.rows.map((n) => ({
    id: n.id,
    title: n.title,
    message: n.message,
    type: n.type,
    read: Boolean(n.read),
    actionUrl: n.action_url || undefined,
    timestamp: n.timestamp instanceof Date ? n.timestamp.toISOString() : String(n.timestamp),
  }));

  const auditLogs: AuditLog[] = canViewStaffAndLogs
    ? (
        await client.query<{
          id: string;
          tenant_id: string | null;
          user_name: string;
          action: string;
          details: string | null;
          ip_address: string | null;
          timestamp: Date;
        }>(
          `SELECT id, tenant_id, user_name, action, details, ip_address, timestamp
           FROM audit_logs WHERE tenant_id = $1 ORDER BY timestamp DESC LIMIT 300`,
          [tenantId]
        )
      ).rows.map((a) => ({
        id: a.id,
        tenantId: a.tenant_id || tenantId,
        userName: a.user_name,
        action: a.action,
        details: a.details || "",
        ipAddress: a.ip_address || undefined,
        timestamp: a.timestamp instanceof Date ? a.timestamp.toISOString() : String(a.timestamp),
      }))
    : [];

  const supportTickets: SupportTicket[] = (
    await client.query<{
      id: string;
      ticket_number: string;
      tenant_id: string;
      tenant_name: string;
      reported_by: string;
      contact_phone: string;
      title: string;
      description: string;
      category: SupportTicket["category"];
      priority: SupportTicket["priority"];
      status: SupportTicket["status"];
      resolution_notes: string | null;
      assigned_to: string | null;
      created_at: Date;
      resolved_at: string | null;
    }>(
      `SELECT id, ticket_number, tenant_id, tenant_name, reported_by, contact_phone, title,
              description, category, priority, status, resolution_notes, assigned_to, created_at, resolved_at
       FROM support_tickets WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [tenantId]
    )
  ).rows.map((t) => ({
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
  }));

  const dailyReports: DailyShiftReport[] = (
    await client.query<{
      id: string;
      tenant_id: string;
      branch_name: string;
      submitted_by: string;
      staff_role: string;
      submitted_at: string;
      report_date: string;
      total_sales: number;
      cash_sales: number;
      mobile_sales: number;
      credit_sales: number;
      total_expenses: number;
      expected_cash: number;
      actual_cash_counted: number;
      variance: number;
      total_units_sold: number;
      sold_items_json: DailyShiftReport["soldItems"];
      daily_expenses_json: DailyShiftReport["dailyExpenses"];
      remaining_stock_summary_json: DailyShiftReport["remainingStockSummary"];
      notes: string | null;
      status: DailyShiftReport["status"];
      approved_by: string | null;
      approved_at: string | null;
    }>(
      `SELECT id, tenant_id, branch_name, submitted_by, staff_role, submitted_at, report_date,
              total_sales, cash_sales, mobile_sales, credit_sales, total_expenses,
              expected_cash, actual_cash_counted, variance, total_units_sold,
              sold_items_json, daily_expenses_json, remaining_stock_summary_json,
              notes, status, approved_by, approved_at
       FROM daily_shift_reports WHERE tenant_id = $1 ORDER BY submitted_at DESC LIMIT 200`,
      [tenantId]
    )
  ).rows.map((r) => ({
    id: r.id,
    tenantId: r.tenant_id,
    branchName: r.branch_name,
    submittedBy: r.submitted_by,
    staffRole: r.staff_role,
    submittedAt: r.submitted_at,
    date: r.report_date,
    totalSales: Number(r.total_sales || 0),
    cashSales: Number(r.cash_sales || 0),
    mobileSales: Number(r.mobile_sales || 0),
    creditSales: Number(r.credit_sales || 0),
    totalExpenses: Number(r.total_expenses || 0),
    expectedCash: Number(r.expected_cash || 0),
    actualCashCounted: Number(r.actual_cash_counted || 0),
    variance: Number(r.variance || 0),
    totalUnitsSold: Number(r.total_units_sold || 0),
    soldItems: Array.isArray(r.sold_items_json) ? r.sold_items_json : [],
    dailyExpenses: Array.isArray(r.daily_expenses_json) ? r.daily_expenses_json : [],
    remainingStockSummary:
      r.remaining_stock_summary_json || {
        totalProductsCount: 0,
        totalUnitsInStore: 0,
        lowStockCount: 0,
        stockSnapshot: [],
      },
    notes: r.notes || undefined,
    status: r.status,
    approvedBy: r.approved_by || undefined,
    approvedAt: r.approved_at || undefined,
  }));

  const transferRows = (
    await client.query<{
      id: string;
      tenant_id: string;
      transfer_number: string;
      from_branch_id: string;
      to_branch_id: string;
      from_branch_name: string;
      to_branch_name: string;
      status: StockTransfer["status"];
      notes: string | null;
      requested_by: string;
      received_by: string | null;
      created_at: Date;
      received_at: Date | null;
    }>(
      `SELECT id, tenant_id, transfer_number, from_branch_id, to_branch_id,
              from_branch_name, to_branch_name, status, notes, requested_by,
              received_by, created_at, received_at
       FROM stock_transfers WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [tenantId]
    )
  ).rows;

  const transferIds = transferRows.map((t) => t.id);
  const transferItemsById = new Map<string, StockTransfer["items"]>();
  if (transferIds.length > 0) {
    const tItemsRes = await client.query<{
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
      [tenantId, transferIds]
    );
    for (const item of tItemsRes.rows) {
      const list = transferItemsById.get(item.transfer_id) || [];
      list.push({
        productId: item.product_id,
        productName: item.product_name,
        sku: item.sku,
        quantity: Number(item.quantity),
        unitCost: Number(item.unit_cost),
      });
      transferItemsById.set(item.transfer_id, list);
    }
  }

  const transfers: StockTransfer[] = transferRows.map((t) => ({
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
    items: transferItemsById.get(t.id) || [],
    createdAt: t.created_at instanceof Date ? t.created_at.toISOString() : String(t.created_at),
    receivedAt: t.received_at instanceof Date ? t.received_at.toISOString() : undefined,
  }));

  return {
    business,
    branches,
    products,
    sales,
    customers,
    expenses,
    suppliers,
    purchaseOrders,
    onlineOrders,
    deliveries,
    warehouses,
    transfers,
    cashRegister,
    notifications,
    auditLogs,
    stockMovements,
    employees,
    supportTickets,
    dailyReports,
    activeDayLabel: businessDate,
  };
}
