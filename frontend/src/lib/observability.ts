import { randomUUID } from "crypto";

type LogLevel = "info" | "warn" | "error";

const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "pin",
  "pinhash",
  "secret",
  "token",
  "turnstiletoken",
  "authorization",
  "cookie",
  "sessionid",
  "apikey",
  "key",
  "dsn",
  "email",
  "phone",
]);

function sanitizeContext(value: unknown, depth = 0): unknown {
  if (depth > 3 || value === null || value === undefined) return value;
  if (typeof value === "string") return value.slice(0, 300);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 12).map((item) => sanitizeContext(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeContext(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

/** Emits single-line structured JSON logs with automatic PII and credential redaction. */
export function logServerEvent(
  level: LogLevel,
  event: string,
  context?: Record<string, unknown>
): void {
  const entry = {
    ts: new Date().toISOString(),
    service: "crestpos-web",
    level,
    event,
    ...(context ? { context: sanitizeContext(context) } : {}),
  };

  const serialized = JSON.stringify(entry);
  if (level === "error") {
    console.error(serialized);
  } else if (level === "warn") {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
}

interface ParsedDsn {
  storeUrl: string;
  publicKey: string;
}

function parseDsn(rawDsn: string): ParsedDsn | null {
  try {
    const u = new URL(rawDsn);
    const publicKey = u.username;
    const projectId = u.pathname.replace(/^\/+/, "");
    if (!publicKey || !projectId) return null;
    return {
      storeUrl: `${u.protocol}//${u.host}/api/${projectId}/store/`,
      publicKey,
    };
  } catch {
    return null;
  }
}

/** Logs exception details cleanly and forwards a scrubbed event if error reporting DSN is configured. */
export async function captureServerException(
  err: unknown,
  context?: Record<string, unknown>
): Promise<void> {
  const message = err instanceof Error ? err.message : String(err || "Unknown error");
  const name = err instanceof Error ? err.name : "Error";

  logServerEvent("error", "unhandled_server_exception", {
    errorName: name,
    errorMessage: message.slice(0, 240),
    ...context,
  });

  const rawDsn = process.env.SENTRY_DSN?.trim();
  if (!rawDsn) return;

  const parsed = parseDsn(rawDsn);
  if (!parsed) return;

  try {
    await fetch(parsed.storeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=crestpos-web/1.0`,
      },
      signal: AbortSignal.timeout(2_500),
      body: JSON.stringify({
        event_id: randomUUID().replace(/-/g, ""),
        timestamp: Math.floor(Date.now() / 1000),
        platform: "node",
        level: "error",
        environment: process.env.NODE_ENV || "production",
        exception: {
          values: [{ type: name, value: message.slice(0, 240) }],
        },
        extra: context ? sanitizeContext(context) : {},
      }),
    });
  } catch {
    // Telemetry failures must never impact request execution
  }
}
