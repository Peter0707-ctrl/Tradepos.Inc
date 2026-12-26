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
