import type { PoolClient } from "pg";
import { SCHEMA_DDL_SQL, SECURITY_HARDENING_SQL } from "./schemaSql";

export interface MigrationDefinition {
  version: string;
  description: string;
  sql: string;
}

export const MIGRATION_0002_SQL = `
CREATE TABLE IF NOT EXISTS rate_limit_hits (
    bucket_key VARCHAR(160) PRIMARY KEY,
    window_start BIGINT NOT NULL,
    hit_count INT NOT NULL DEFAULT 1,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_hits_updated
    ON rate_limit_hits(updated_at);
CREATE INDEX IF NOT EXISTS idx_sales_tenant_branch_created
    ON sales(tenant_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_products_tenant_branch
    ON products(tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_expenses_tenant_date
    ON expenses(tenant_id, date DESC);
`;

export const MIGRATION_0003_SQL = `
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
`;

export const MIGRATIONS: MigrationDefinition[] = [
  {
    version: "0001_baseline_schema",
    description: "Initial multi-tenant CrestPOS tables, constraints, and RLS policies",
    sql: `${SCHEMA_DDL_SQL}\n${SECURITY_HARDENING_SQL}`,
  },
  {
    version: "0002_rate_limit_hits_and_indexes",
    description: "Shared multi-worker rate_limit_hits store and composite branch/date indexes",
    sql: MIGRATION_0002_SQL,
  },
  {
    version: "0003_enterprise_erp_and_transfers",
    description: "Tenant fiscal sequences, API idempotency keys, inter-branch transfers, and branch SKU uniqueness",
    sql: MIGRATION_0003_SQL,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export async function runPendingMigrations(client: PoolClient): Promise<string[]> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(64) PRIMARY KEY,
      description TEXT,
      applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const appliedRes = await client.query<{ version: string }>(
    `SELECT version FROM schema_migrations ORDER BY version ASC`
  );
  const applied = new Set(appliedRes.rows.map((r) => r.version));
  const newlyApplied: string[] = [];

  for (const mig of MIGRATIONS) {
    if (applied.has(mig.version)) continue;

    await client.query("BEGIN");
    try {
      await client.query(mig.sql);
      await client.query(
        `INSERT INTO schema_migrations (version, description) VALUES ($1, $2)
         ON CONFLICT (version) DO NOTHING`,
        [mig.version, mig.description]
      );
      await client.query("COMMIT");
      newlyApplied.push(mig.version);
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  return newlyApplied;
}
