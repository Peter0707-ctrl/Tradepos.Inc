import { Pool, type PoolClient, types } from "pg";

types.setTypeParser(types.builtins.NUMERIC, (val: string) => parseFloat(val));
types.setTypeParser(types.builtins.INT8, (val: string) => parseInt(val, 10));

let poolInstance: Pool | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

function buildPoolConfig(): {
  connectionString: string;
  ssl: false | { rejectUnauthorized: boolean };
} {
  const rawUrl = process.env.DATABASE_URL?.trim();
  if (!rawUrl) {
    throw new Error("DATABASE_URL environment variable is not configured.");
  }

  const parsed = new URL(rawUrl);
  const hostname = parsed.hostname.toLowerCase();
  const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();
  parsed.searchParams.delete("sslmode");

  const isLocalHost =
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";

  const useSsl =
    sslMode === "require" ||
    sslMode === "verify-ca" ||
    sslMode === "verify-full" ||
    hostname.endsWith(".railway.internal") ||
    hostname.endsWith(".rlwy.net") ||
    (!isLocalHost && (process.env.NODE_ENV || "").toLowerCase() === "production");

  return {
    connectionString: parsed.toString(),
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  };
}

export function getPool(): Pool {
  if (!poolInstance) {
    const cfg = buildPoolConfig();
    poolInstance = new Pool({
      connectionString: cfg.connectionString,
      ssl: cfg.ssl,
      max: 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
    });
  }
  return poolInstance;
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
}

export async function withTenantTransaction<T>(
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const safeTenantId = tenantId.trim();
  if (!safeTenantId) {
    throw new Error("Missing tenant scope");
  }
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
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDbHealth(): Promise<{ connected: boolean; latencyMs: number }> {
  const started = Date.now();
  if (!isDatabaseConfigured()) {
    return { connected: false, latencyMs: 0 };
  }
  try {
    await getPool().query("SELECT 1");
    return { connected: true, latencyMs: Date.now() - started };
  } catch {
    return { connected: false, latencyMs: Date.now() - started };
  }
}
