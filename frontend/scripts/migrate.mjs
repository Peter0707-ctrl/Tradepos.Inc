import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";

async function main() {
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  const parsed = new URL(dbUrl);
  const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();
  parsed.searchParams.delete("sslmode");

  const useSsl =
    sslMode === "require" ||
    sslMode === "verify-ca" ||
    sslMode === "verify-full" ||
    parsed.hostname.endsWith(".railway.internal") ||
    parsed.hostname.endsWith(".rlwy.net");

  const pool = new Pool({
    connectionString: parsed.toString(),
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  });

  const repoRoot = path.resolve(process.cwd(), "..");
  const baseSchema = readFileSync(path.join(repoRoot, "database", "schema.sql"), "utf8");
  const hardeningSql = readFileSync(path.join(repoRoot, "database", "security_hardening.sql"), "utf8");
  const migrationsDir = path.join(repoRoot, "database", "migrations");
  const migrationFiles = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  const migrations = [
    {
      version: "0001_baseline_schema",
      desc: "Baseline schema and RLS policies",
      sql: `${baseSchema}\n${hardeningSql}`,
    },
    ...migrationFiles.map((fileName) => ({
      version: fileName.replace(/\.sql$/i, ""),
      desc: `Migration ${fileName}`,
      sql: readFileSync(path.join(migrationsDir, fileName), "utf8"),
    })),
  ];

  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(94827103)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(64) PRIMARY KEY,
        description TEXT,
        applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    const existing = await client.query("SELECT version FROM schema_migrations");
    const done = new Set(existing.rows.map((r) => r.version));

    for (const m of migrations) {
      if (done.has(m.version)) {
        console.log(`Migration ${m.version}: already applied`);
        continue;
      }
      await client.query("BEGIN");
      await client.query(m.sql);
      await client.query(
        "INSERT INTO schema_migrations (version, description) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING",
        [m.version, m.desc]
      );
      await client.query("COMMIT");
      console.log(`Migration ${m.version}: APPLIED`);
    }
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    console.error("Migration failed:", err);
    process.exit(1);
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock(94827103)");
    } catch {}
    client.release();
    await pool.end();
  }
}

main();
