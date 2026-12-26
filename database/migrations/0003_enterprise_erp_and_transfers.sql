-- Migration 0003: Enterprise ERP primitives (tenant_sequences, idempotency_keys, stock_transfers)

CREATE TABLE IF NOT EXISTS tenant_sequences (
    tenant_id VARCHAR(64) NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    seq_key VARCHAR(64) NOT NULL,
    last_value BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (tenant_id, seq_key)
);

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

CREATE INDEX IF NOT EXISTS idx_idempotency_expires
    ON idempotency_keys(expires_at);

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

CREATE INDEX IF NOT EXISTS idx_stock_transfers_tenant_status
    ON stock_transfers(tenant_id, status, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_stock_transfer_items_transfer
    ON stock_transfer_items(transfer_id);

-- Allow identical SKU codes across distinct branches of the same tenant for transfers
ALTER TABLE products DROP CONSTRAINT IF EXISTS uq_products_tenant_sku;
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_tenant_branch_sku
    ON products (tenant_id, COALESCE(branch_id, ''), sku);

DO $$
DECLARE
  tbl TEXT;
  erp_tables TEXT[] := ARRAY[
    'tenant_sequences',
    'idempotency_keys',
    'stock_transfers',
    'stock_transfer_items'
  ];
BEGIN
  FOREACH tbl IN ARRAY erp_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (current_setting(''app.bypass_rls'', true) = ''true'' OR tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')) WITH CHECK (current_setting(''app.bypass_rls'', true) = ''true'' OR tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), ''''))',
      tbl, tbl
    );
  END LOOP;
END $$;
