import { Pool, PoolClient, types } from "pg";
import { runPendingMigrations } from "./migrations";

// Parse PostgreSQL NUMERIC / BIGINT cleanly to JavaScript numbers where safe
types.setTypeParser(types.builtins.NUMERIC, (val: string) => parseFloat(val));
types.setTypeParser(types.builtins.INT8, (val: string) => parseInt(val, 10));

const globalForDb = globalThis as unknown as {
  __tradeposPgPool?: Pool;
  __tradeposSchemaPromise?: Promise<void>;
  __tradeposSchemaReady?: boolean;
};

function buildPoolConfig(): { connectionString: string; ssl: false | { rejectUnauthorized: boolean } } {
  const rawUrl = process.env.DATABASE_URL?.trim();
  if (!rawUrl) {
    throw new Error("DATABASE_URL environment variable is not configured.");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid DATABASE_URL configuration.");
  }

  const hostname = parsed.hostname.toLowerCase();
  const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();

  // Remove sslmode from connectionString so node-postgres v8 uses our explicit TLS config cleanly
  parsed.searchParams.delete("sslmode");

  const isLocalHost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1";

  const useSsl =
    sslMode === "require" ||
    sslMode === "verify-ca" ||
    sslMode === "verify-full" ||
    hostname.endsWith(".railway.internal") ||
    hostname.endsWith(".rlwy.net") ||
    (!isLocalHost && process.env.NODE_ENV === "production");

  return {
    connectionString: parsed.toString(),
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  };
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

export function getPool(): Pool {
  if (!globalForDb.__tradeposPgPool) {
    const cfg = buildPoolConfig();
    globalForDb.__tradeposPgPool = new Pool({
      connectionString: cfg.connectionString,
      ssl: cfg.ssl,
      max: 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
    });
  }
  return globalForDb.__tradeposPgPool;
}

export async function ensureDatabaseSchema(): Promise<void> {
  if (globalForDb.__tradeposSchemaReady) return;
  if (globalForDb.__tradeposSchemaPromise) {
    return globalForDb.__tradeposSchemaPromise;
  }

  globalForDb.__tradeposSchemaPromise = (async () => {
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query("SELECT pg_advisory_lock(94827103)");
      await runPendingMigrations(client);
      await client.query("DELETE FROM sessions WHERE expires_at < NOW()");
      await client.query(
        "DELETE FROM rate_limit_hits WHERE updated_at < NOW() - INTERVAL '2 days'"
      );
      await client.query("DELETE FROM idempotency_keys WHERE expires_at < NOW()");
      globalForDb.__tradeposSchemaReady = true;
    } catch (err) {
      globalForDb.__tradeposSchemaPromise = undefined;
      throw err;
    } finally {
      try {
        await client.query("SELECT pg_advisory_unlock(94827103)");
      } catch {
        // ignore unlock errors if connection closed
      }
      client.release();
    }
  })();

  return globalForDb.__tradeposSchemaPromise;
}

/**
 * Runs a transactional query block strictly scoped to a verified tenant via PostgreSQL RLS.
 */
export async function withTenantDb<T>(
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const safeTenantId = tenantId.trim();
  if (!safeTenantId) {
    throw new Error("Missing tenant scope");
  }
  await ensureDatabaseSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT set_config('app.bypass_rls', 'false', true), set_config('app.current_tenant_id', $1, true)",
      [safeTenantId]
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback failure
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Runs a privileged transactional block exclusively for authentication lookups,
 * verified payment webhook reconciliation, or authenticated SUPER_ADMIN routes.
 */
export async function withSystemDb<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  await ensureDatabaseSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT set_config('app.bypass_rls', 'true', true), set_config('app.current_tenant_id', '', true)"
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback failure
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDatabaseHealth(): Promise<{
  connected: boolean;
  latencyMs: number;
  schemaRevision: string | null;
}> {
  const started = Date.now();
  try {
    if (!isDatabaseConfigured()) {
      return { connected: false, latencyMs: 0, schemaRevision: null };
    }
    await ensureDatabaseSchema();
    const res = await getPool().query<{ version: string }>(
      `SELECT version FROM schema_migrations ORDER BY applied_at DESC, version DESC LIMIT 1`
    );
    return {
      connected: true,
      latencyMs: Date.now() - started,
      schemaRevision: res.rows[0]?.version || null,
    };
  } catch {
    return { connected: false, latencyMs: Date.now() - started, schemaRevision: null };
  }
}
