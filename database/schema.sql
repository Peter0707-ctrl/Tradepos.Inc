-- =============================================================
-- TradePOS / CrestPOS Cloud — Complete Multi-Tenant PostgreSQL Schema
-- Idempotent DDL covering all core + operational + billing tables
-- =============================================================

-- 1. Tenants / Businesses
CREATE TABLE IF NOT EXISTS businesses (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    business_type VARCHAR(100) NOT NULL,
    location VARCHAR(255),
    currency VARCHAR(10) DEFAULT 'TZS',
    tax_rate NUMERIC(5, 2) DEFAULT 18.00,
    phone VARCHAR(50),
    email VARCHAR(255),
    subscription_plan VARCHAR(50) DEFAULT 'STARTER',
    subscription_status VARCHAR(50) DEFAULT 'PENDING',
    subscription_expiry DATE,
    logo_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE businesses ADD COLUMN IF NOT EXISTS logo_url TEXT;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;

-- 2. Branches
CREATE TABLE IF NOT EXISTS branches (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    location VARCHAR(255),
    is_main BOOLEAN DEFAULT FALSE,
    phone VARCHAR(50),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_branches_tenant ON branches(tenant_id);

-- 3. Users / Employees
CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    branch_id VARCHAR(64) REFERENCES branches(id) ON DELETE SET NULL,
    branch_name VARCHAR(255),
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone VARCHAR(50) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    pin_hash VARCHAR(255),
    avatar_url TEXT,
    role VARCHAR(50) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'Active',
    last_active VARCHAR(64) DEFAULT 'Sasa hivi',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS branch_name VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_hash VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'Active';
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_active VARCHAR(64) DEFAULT 'Sasa hivi';
CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email));

-- 4. Server-Side Sessions
CREATE TABLE IF NOT EXISTS sessions (
    id VARCHAR(128) PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL,
    tenant_id VARCHAR(64) REFERENCES businesses(id) ON DELETE CASCADE,
    impersonating_tenant_id VARCHAR(64) REFERENCES businesses(id) ON DELETE SET NULL,
    role VARCHAR(50) NOT NULL,
    ip_address VARCHAR(64),
    user_agent TEXT,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- 5. Persistent Brute-Force Rate Limiting
CREATE TABLE IF NOT EXISTS login_attempts (
    attempt_key VARCHAR(255) PRIMARY KEY,
    fail_count INT NOT NULL DEFAULT 0,
    locked_until TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 6. Products & Inventory
CREATE TABLE IF NOT EXISTS products (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    branch_id VARCHAR(64) REFERENCES branches(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    sku VARCHAR(100) NOT NULL,
    barcode VARCHAR(100),
    category VARCHAR(100),
    brand VARCHAR(100),
    buying_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    selling_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    wholesale_price NUMERIC(12, 2) DEFAULT 0.00,
    stock_quantity INT NOT NULL DEFAULT 0,
    min_stock INT DEFAULT 5,
    max_stock INT DEFAULT 100,
    unit VARCHAR(20) DEFAULT 'Pcs',
    supplier_id VARCHAR(64),
    expiry_date VARCHAR(32),
    image_url TEXT,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE products ADD COLUMN IF NOT EXISTS supplier_id VARCHAR(64);
ALTER TABLE products ADD COLUMN IF NOT EXISTS expiry_date VARCHAR(32);
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_products_tenant ON products(tenant_id);
CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(tenant_id, barcode);

-- 7. Customers & CRM
CREATE TABLE IF NOT EXISTS customers (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    phone VARCHAR(50) NOT NULL,
    email VARCHAR(255),
    address TEXT,
    total_spent NUMERIC(12, 2) DEFAULT 0.00,
    debt_balance NUMERIC(12, 2) DEFAULT 0.00,
    loyalty_points INT DEFAULT 0,
    last_purchase_date VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS last_purchase_date VARCHAR(64);
CREATE INDEX IF NOT EXISTS idx_customers_tenant ON customers(tenant_id);

-- 8. Sales & Invoices
CREATE TABLE IF NOT EXISTS sales (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    branch_id VARCHAR(64) REFERENCES branches(id) ON DELETE CASCADE,
    sale_number VARCHAR(100) NOT NULL,
    subtotal NUMERIC(12, 2) NOT NULL,
    tax NUMERIC(12, 2) DEFAULT 0.00,
    discount NUMERIC(12, 2) DEFAULT 0.00,
    total NUMERIC(12, 2) NOT NULL,
    paid_amount NUMERIC(12, 2) NOT NULL,
    balance NUMERIC(12, 2) DEFAULT 0.00,
    payment_method VARCHAR(50) NOT NULL,
    customer_id VARCHAR(64),
    customer_name VARCHAR(255),
    customer_phone VARCHAR(50),
    cashier_name VARCHAR(255),
    status VARCHAR(50) DEFAULT 'COMPLETED',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS customer_id VARCHAR(64);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(50);
CREATE INDEX IF NOT EXISTS idx_sales_tenant ON sales(tenant_id);

-- 9. Sale Items
CREATE TABLE IF NOT EXISTS sale_items (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    sale_id VARCHAR(64) NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    product_id VARCHAR(64) NOT NULL REFERENCES products(id),
    product_name VARCHAR(255) NOT NULL DEFAULT '',
    quantity INT NOT NULL,
    price NUMERIC(12, 2) NOT NULL,
    total NUMERIC(12, 2) NOT NULL
);
ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS product_name VARCHAR(255) NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_sale_items_tenant ON sale_items(tenant_id, sale_id);

-- 10. Expenses
CREATE TABLE IF NOT EXISTS expenses (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    branch_id VARCHAR(64) REFERENCES branches(id) ON DELETE CASCADE,
    category VARCHAR(100) NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    payment_method VARCHAR(50) DEFAULT 'CASH',
    amount NUMERIC(12, 2) NOT NULL,
    date DATE NOT NULL,
    recorded_by VARCHAR(255),
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS payment_method VARCHAR(50) DEFAULT 'CASH';
CREATE INDEX IF NOT EXISTS idx_expenses_tenant ON expenses(tenant_id);

-- 11. Suppliers
CREATE TABLE IF NOT EXISTS suppliers (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    phone VARCHAR(50) NOT NULL,
    email VARCHAR(255),
    address TEXT,
    total_purchased NUMERIC(12, 2) DEFAULT 0.00,
    amount_owed NUMERIC(12, 2) DEFAULT 0.00,
    last_purchase_date VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_suppliers_tenant ON suppliers(tenant_id);

-- 12. Purchase Orders
CREATE TABLE IF NOT EXISTS purchase_orders (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    supplier_id VARCHAR(64) NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
    supplier_name VARCHAR(255) NOT NULL,
    order_number VARCHAR(100) NOT NULL,
    items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    status VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    due_date VARCHAR(32) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_tenant ON purchase_orders(tenant_id);

-- 13. Online Orders
CREATE TABLE IF NOT EXISTS online_orders (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    order_number VARCHAR(100) NOT NULL,
    customer_name VARCHAR(255) NOT NULL,
    phone VARCHAR(50) NOT NULL,
    address TEXT NOT NULL,
    items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    total NUMERIC(12, 2) NOT NULL,
    delivery_fee NUMERIC(12, 2) DEFAULT 0.00,
    driver_name VARCHAR(255),
    driver_phone VARCHAR(50),
    packed_by VARCHAR(255),
    issue_notes TEXT,
    status VARCHAR(50) DEFAULT 'PENDING',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE online_orders ADD COLUMN IF NOT EXISTS items_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE online_orders ADD COLUMN IF NOT EXISTS driver_name VARCHAR(255);
ALTER TABLE online_orders ADD COLUMN IF NOT EXISTS driver_phone VARCHAR(50);
ALTER TABLE online_orders ADD COLUMN IF NOT EXISTS packed_by VARCHAR(255);
ALTER TABLE online_orders ADD COLUMN IF NOT EXISTS issue_notes TEXT;
CREATE INDEX IF NOT EXISTS idx_online_orders_tenant ON online_orders(tenant_id);

-- 14. Deliveries
CREATE TABLE IF NOT EXISTS deliveries (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    order_number VARCHAR(100) NOT NULL,
    customer_name VARCHAR(255) NOT NULL,
    phone VARCHAR(50) NOT NULL,
    address TEXT NOT NULL,
    driver_name VARCHAR(255) NOT NULL,
    fee NUMERIC(12, 2) DEFAULT 0.00,
    status VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_deliveries_tenant ON deliveries(tenant_id);

-- 15. Warehouses
CREATE TABLE IF NOT EXISTS warehouses (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    location VARCHAR(255),
    stock_value NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
    total_items INT NOT NULL DEFAULT 0,
    manager VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_warehouses_tenant ON warehouses(tenant_id);

-- 16. Cash Registers (per tenant + branch + business_date)
CREATE TABLE IF NOT EXISTS cash_registers (
    id VARCHAR(128) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    branch_id VARCHAR(64) NOT NULL,
    business_date VARCHAR(20) NOT NULL,
    opening_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    cash_sales NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    cash_expenses NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    cash_deposits NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    cash_withdrawals NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    actual_cash NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    is_open BOOLEAN NOT NULL DEFAULT TRUE,
    opened_at VARCHAR(64),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cash_registers_tenant ON cash_registers(tenant_id, branch_id, business_date);

-- 17. Stock Movements
CREATE TABLE IF NOT EXISTS stock_movements (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    branch_id VARCHAR(64),
    product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    product_name VARCHAR(255) NOT NULL,
    type VARCHAR(16) NOT NULL,
    quantity INT NOT NULL,
    reason VARCHAR(255) NOT NULL,
    unit_cost NUMERIC(12, 2),
    total_value NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    recorded_by VARCHAR(255) NOT NULL,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_stock_movements_tenant ON stock_movements(tenant_id);

-- 18. Daily Shift Reports
CREATE TABLE IF NOT EXISTS daily_shift_reports (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    branch_name VARCHAR(255) NOT NULL,
    submitted_by VARCHAR(255) NOT NULL,
    staff_role VARCHAR(50) NOT NULL,
    submitted_at VARCHAR(64) NOT NULL,
    report_date VARCHAR(20) NOT NULL,
    total_sales NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    cash_sales NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    mobile_sales NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    credit_sales NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_expenses NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    expected_cash NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    actual_cash_counted NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    variance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_units_sold INT NOT NULL DEFAULT 0,
    sold_items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    daily_expenses_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    remaining_stock_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    notes TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING_REVIEW',
    approved_by VARCHAR(255),
    approved_at VARCHAR(64)
);
CREATE INDEX IF NOT EXISTS idx_daily_reports_tenant ON daily_shift_reports(tenant_id, report_date);

-- 19. Support Tickets
CREATE TABLE IF NOT EXISTS support_tickets (
    id VARCHAR(64) PRIMARY KEY,
    ticket_number VARCHAR(64) NOT NULL,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    tenant_name VARCHAR(255) NOT NULL,
    reported_by VARCHAR(255) NOT NULL,
    contact_phone VARCHAR(50) NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    category VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
    priority VARCHAR(32) NOT NULL DEFAULT 'NORMAL',
    status VARCHAR(32) NOT NULL DEFAULT 'OPEN',
    resolution_notes TEXT,
    assigned_to VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    resolved_at VARCHAR(64)
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_tenant ON support_tickets(tenant_id);

-- 20. Notifications
CREATE TABLE IF NOT EXISTS notifications (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    type VARCHAR(32) NOT NULL DEFAULT 'SYSTEM',
    read BOOLEAN NOT NULL DEFAULT FALSE,
    action_url VARCHAR(255),
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_notifications_tenant ON notifications(tenant_id);

-- 21. Subscription Payments & Verifications (Authoritative Server-Side Pricing)
CREATE TABLE IF NOT EXISTS subscription_payments (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    order_tracking_id VARCHAR(128) UNIQUE,
    merchant_reference VARCHAR(128) NOT NULL UNIQUE,
    plan_id VARCHAR(50) NOT NULL,
    billing_cycle VARCHAR(32) NOT NULL DEFAULT 'MONTHLY',
    months INT NOT NULL DEFAULT 1,
    amount NUMERIC(12, 2) NOT NULL,
    currency VARCHAR(10) NOT NULL DEFAULT 'TZS',
    payment_method VARCHAR(50) NOT NULL DEFAULT 'ONLINE_CHECKOUT',
    manual_reference VARCHAR(128),
    status VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    gateway_status_code INT,
    gateway_confirmation_code VARCHAR(128),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    verified_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS idx_sub_payments_tenant ON subscription_payments(tenant_id);

-- 22. Audit Logs (tenant_id nullable for platform admin logs)
CREATE TABLE IF NOT EXISTS audit_logs (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) REFERENCES businesses(id) ON DELETE CASCADE,
    user_name VARCHAR(255) NOT NULL,
    action VARCHAR(100) NOT NULL,
    details TEXT,
    ip_address VARCHAR(64),
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE audit_logs ALTER COLUMN tenant_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON audit_logs(tenant_id);

-- 23. Shared Multi-Worker Sliding/Tumbling Window Rate Limiting
CREATE TABLE IF NOT EXISTS rate_limit_hits (
    bucket_key VARCHAR(160) PRIMARY KEY,
    window_start BIGINT NOT NULL,
    hit_count INT NOT NULL DEFAULT 1,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_hits_updated ON rate_limit_hits(updated_at);
CREATE INDEX IF NOT EXISTS idx_sales_tenant_branch_created ON sales(tenant_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_products_tenant_branch ON products(tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_expenses_tenant_date ON expenses(tenant_id, date DESC);

-- 24. Monotonic Per-Tenant Fiscal & ERP Sequences
CREATE TABLE IF NOT EXISTS tenant_sequences (
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    seq_key VARCHAR(64) NOT NULL,
    last_value BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (tenant_id, seq_key)
);

-- 25. API Write Idempotency Deduplication Keys
CREATE TABLE IF NOT EXISTS idempotency_keys (
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    idempotency_key VARCHAR(128) NOT NULL,
    route_key VARCHAR(100) NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    status_code INT NOT NULL,
    response_json JSONB NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT (CURRENT_TIMESTAMP + INTERVAL '24 hours'),
    PRIMARY KEY (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON idempotency_keys(expires_at);

-- 26. Inter-Branch & Warehouse Stock Transfers
CREATE TABLE IF NOT EXISTS stock_transfers (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    transfer_number VARCHAR(64) NOT NULL,
    from_branch_id VARCHAR(64) NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    to_branch_id VARCHAR(64) NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    from_branch_name VARCHAR(255) NOT NULL,
    to_branch_name VARCHAR(255) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'IN_TRANSIT',
    notes TEXT,
    requested_by VARCHAR(255) NOT NULL,
    received_by VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    received_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT uq_stock_transfers_tenant_num UNIQUE (tenant_id, transfer_number),
    CONSTRAINT chk_stock_transfers_branches CHECK (from_branch_id <> to_branch_id)
);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_tenant_status ON stock_transfers(tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS stock_transfer_items (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    transfer_id VARCHAR(64) NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
    product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    product_name VARCHAR(255) NOT NULL,
    sku VARCHAR(100) NOT NULL,
    quantity INT NOT NULL CHECK (quantity > 0),
    unit_cost NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (unit_cost >= 0)
);
CREATE INDEX IF NOT EXISTS idx_stock_transfer_items_transfer ON stock_transfer_items(transfer_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_products_tenant_branch_sku
    ON products (tenant_id, COALESCE(branch_id, ''), sku);

