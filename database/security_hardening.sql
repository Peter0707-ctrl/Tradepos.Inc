-- =============================================================
-- TradePOS / CrestPOS Cloud — PostgreSQL Security Hardening
-- 1. Schema permissions hardening
-- 2. Strict UNIQUE & CHECK data integrity constraints (idempotent)
-- 3. Row-Level Security (RLS) tenant isolation on all tenant tables
-- =============================================================

-- 1. Revoke public schema creation from PUBLIC
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- 2. Integrity & Tenant-Scoped UNIQUE / CHECK Constraints (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_users_tenant_email') THEN
    ALTER TABLE users ADD CONSTRAINT uq_users_tenant_email UNIQUE (tenant_id, email);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_products_tenant_sku') THEN
    ALTER TABLE products ADD CONSTRAINT uq_products_tenant_sku UNIQUE (tenant_id, sku);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_sales_tenant_number') THEN
    ALTER TABLE sales ADD CONSTRAINT uq_sales_tenant_number UNIQUE (tenant_id, sale_number);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_online_orders_tenant_number') THEN
    ALTER TABLE online_orders ADD CONSTRAINT uq_online_orders_tenant_number UNIQUE (tenant_id, order_number);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_purchase_orders_tenant_number') THEN
    ALTER TABLE purchase_orders ADD CONSTRAINT uq_purchase_orders_tenant_number UNIQUE (tenant_id, order_number);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_support_tickets_number') THEN
    ALTER TABLE support_tickets ADD CONSTRAINT uq_support_tickets_number UNIQUE (tenant_id, ticket_number);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_businesses_tax_rate') THEN
    ALTER TABLE businesses ADD CONSTRAINT chk_businesses_tax_rate CHECK (tax_rate >= 0 AND tax_rate <= 100);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_non_negative') THEN
    ALTER TABLE products ADD CONSTRAINT chk_products_non_negative CHECK (buying_price >= 0 AND selling_price >= 0 AND stock_quantity >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_sales_non_negative') THEN
    ALTER TABLE sales ADD CONSTRAINT chk_sales_non_negative CHECK (subtotal >= 0 AND total >= 0 AND paid_amount >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_sale_items_positive') THEN
    ALTER TABLE sale_items ADD CONSTRAINT chk_sale_items_positive CHECK (quantity > 0 AND price >= 0 AND total >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_expenses_non_negative') THEN
    ALTER TABLE expenses ADD CONSTRAINT chk_expenses_non_negative CHECK (amount >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_online_orders_non_negative') THEN
    ALTER TABLE online_orders ADD CONSTRAINT chk_online_orders_non_negative CHECK (total >= 0 AND delivery_fee >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_subscription_payments_positive') THEN
    ALTER TABLE subscription_payments ADD CONSTRAINT chk_subscription_payments_positive CHECK (amount >= 0 AND months > 0);
  END IF;
END $$;

-- 3. Enable & Force Row-Level Security (RLS) on businesses + all tenant-owned tables.
-- Application transactions MUST set either:
--   SET LOCAL app.current_tenant_id = '<tenant_id>';
-- or (exclusively for auth verification & verified SUPER_ADMIN admin routes):
--   SET LOCAL app.bypass_rls = 'true';
ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE businesses FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_businesses ON businesses;
CREATE POLICY tenant_isolation_businesses ON businesses
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR id = NULLIF(current_setting('app.current_tenant_id', true), '')
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR id = NULLIF(current_setting('app.current_tenant_id', true), '')
  );

DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'branches',
    'users',
    'products',
    'customers',
    'sales',
    'sale_items',
    'expenses',
    'suppliers',
    'purchase_orders',
    'online_orders',
    'deliveries',
    'warehouses',
    'cash_registers',
    'stock_movements',
    'daily_shift_reports',
    'support_tickets',
    'notifications',
    'subscription_payments',
    'audit_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (current_setting(''app.bypass_rls'', true) = ''true'' OR tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')) WITH CHECK (current_setting(''app.bypass_rls'', true) = ''true'' OR tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), ''''))',
      tbl, tbl
    );
  END LOOP;
END $$;
