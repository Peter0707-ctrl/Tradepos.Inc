import { isDatabaseConfigured, withSystemDb } from "./db";

export interface WindowRateLimitResult {
  allowed: boolean;
  blocked: boolean;
  hitCount: number;
  remaining: number;
  retryAfterSeconds: number;
}

interface MemoryBucket {
  windowStart: number;
  hitCount: number;
}

const memoryBuckets = new Map<string, MemoryBucket>();

/** Clears the process-local fallback buckets (primarily for isolated tests). */
export function resetMemoryRateLimits(): void {
  memoryBuckets.clear();
}

function evaluateMemoryRateLimit(
  normalizedKey: string,
  maxRequests: number,
  windowSeconds: number
): WindowRateLimitResult {
  const nowMs = Date.now();
  const windowMs = Math.max(1, Math.floor(windowSeconds)) * 1000;
  const currentWindowStart = Math.floor(nowMs / windowMs) * windowMs;

  if (memoryBuckets.size > 5000) {
    for (const [k, b] of memoryBuckets.entries()) {
      if (b.windowStart < currentWindowStart) {
        memoryBuckets.delete(k);
      }
    }
  }

  const existing = memoryBuckets.get(normalizedKey);
  const hitCount =
    existing && existing.windowStart === currentWindowStart
      ? existing.hitCount + 1
      : 1;

  memoryBuckets.set(normalizedKey, {
    windowStart: currentWindowStart,
    hitCount,
  });

  const allowed = hitCount <= maxRequests;
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((currentWindowStart + windowMs - nowMs) / 1000));

  return {
    allowed,
    blocked: !allowed,
    hitCount,
    remaining: Math.max(0, maxRequests - hitCount),
    retryAfterSeconds,
  };
}

/**
 * Shared sliding/tumbling fixed-window rate limiter backed by PostgreSQL (`rate_limit_hits`).
 * Automatically resets cleanly when a window rolls over, avoiding permanent lockouts.
 */
export async function checkWindowRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<WindowRateLimitResult> {
  const normalizedKey = bucketKey.trim().slice(0, 160);
  const safeMax = Math.max(1, Math.floor(maxRequests));
  const safeWindowSec = Math.max(1, Math.floor(windowSeconds));

  if (!isDatabaseConfigured()) {
    return evaluateMemoryRateLimit(normalizedKey, safeMax, safeWindowSec);
  }

  const nowMs = Date.now();
  const windowMs = safeWindowSec * 1000;
  const currentWindowStart = Math.floor(nowMs / windowMs) * windowMs;

  const row = await withSystemDb(async (client) => {
    const res = await client.query<{ hit_count: number | string; window_start: number | string }>(
      `INSERT INTO rate_limit_hits (bucket_key, window_start, hit_count, updated_at)
       VALUES ($1, $2, 1, CURRENT_TIMESTAMP)
       ON CONFLICT (bucket_key) DO UPDATE SET
         hit_count = CASE
           WHEN rate_limit_hits.window_start = EXCLUDED.window_start
             THEN rate_limit_hits.hit_count + 1
           ELSE 1
         END,
         window_start = EXCLUDED.window_start,
         updated_at = CURRENT_TIMESTAMP
       RETURNING hit_count, window_start`,
      [normalizedKey, currentWindowStart]
    );
    return res.rows[0];
  });

  const hitCount = Number(row?.hit_count || 1);
  const windowStart = Number(row?.window_start || currentWindowStart);
  const allowed = hitCount <= safeMax;
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((windowStart + windowMs - nowMs) / 1000));

  return {
    allowed,
    blocked: !allowed,
    hitCount,
    remaining: Math.max(0, safeMax - hitCount),
    retryAfterSeconds,
  };
}
