import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getPublicHealth } from "@/app/api/health/route";
import { GET as getDeepHealth } from "@/app/api/health/deep/route";
import { hashSecret, verifySecretHash } from "@/lib/auth";
import { logServerEvent } from "@/lib/observability";
import { checkWindowRateLimit, resetMemoryRateLimits } from "@/lib/rateLimit";
import { detectImageExtension } from "@/lib/s3";
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  resolveSecret,
} from "@/lib/secretVault";
import { safeImageUrl, safeNonNegativeNumber, safePositiveInt } from "@/lib/validate";

describe("Security Controls, Crypto, Validation & Rate Limiting", () => {
  beforeEach(() => {
    resetMemoryRateLimits();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("hashes and verifies scrypt passwords and rejects oversized inputs", async () => {
    const hash = await hashSecret("StrongPass!2026");
    expect(hash.startsWith("scrypt$v1$")).toBe(true);
    expect(await verifySecretHash("StrongPass!2026", hash)).toBe(true);
    expect(await verifySecretHash("WrongPass!2026", hash)).toBe(false);
    await expect(hashSecret("x".repeat(300))).rejects.toThrow();
  });

  it("encrypts/decrypts secret envelopes and fails closed in production without key", () => {
    const testKey = "0123456789abcdef0123456789abcdef";
    const envelope = encryptSecretEnvelope("secret-value", testKey);
    expect(envelope.startsWith("ENC:v1:")).toBe(true);
    expect(decryptSecretEnvelope(envelope, testKey)).toBe("secret-value");
    expect(decryptSecretEnvelope(envelope, "wrong-master-key-12345")).toBeNull();

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("TRADEPOS_VAULT_MASTER_KEY", "");
    vi.stubEnv("VAULT_MASTER_KEY", "");
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("TEST_ENCRYPTED_VAR", envelope);

    expect(resolveSecret("TEST_ENCRYPTED_VAR")).toBeUndefined();
    expect(resolveSecret("NEXT_PUBLIC_ANY_KEY")).toBeUndefined();
  });

  it("sanitizes numeric inputs, image URLs, and binary image magic bytes", () => {
    expect(safeNonNegativeNumber(-50, 0)).toBe(0);
    expect(safeNonNegativeNumber(Number.NaN, 0)).toBe(0);
    expect(safePositiveInt(0, 1)).toBe(1);
    expect(safePositiveInt(3.9, 1)).toBe(3);

    expect(safeImageUrl("javascript:alert(1)")).toBeNull();
    expect(safeImageUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(safeImageUrl("/api/media/tenants/t1/../t2/a.png", "t1")).toBeNull();
    expect(safeImageUrl("/api/media/tenants/t2/a.png", "t1")).toBeNull();
    expect(safeImageUrl("/api/media/tenants/t1/avatars/u.png", "t1")).toBe(
      "/api/media/tenants/t1/avatars/u.png"
    );

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(detectImageExtension(pngHeader)?.ext).toBe("png");
    const svgBuffer = Buffer.from("<svg><script>alert(1)</script></svg>");
    expect(detectImageExtension(svgBuffer)).toBeNull();
  });

  it("enforces windowed rate limiting accurately per bucket", async () => {
    for (let i = 1; i <= 5; i += 1) {
      const res = await checkWindowRateLimit("ai:user-1:127.0.0.1", 5, 60);
      expect(res.allowed).toBe(true);
      expect(res.hitCount).toBe(i);
    }

    const sixth = await checkWindowRateLimit("ai:user-1:127.0.0.1", 5, 60);
    expect(sixth.allowed).toBe(false);
    expect(sixth.blocked).toBe(true);
    expect(sixth.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    const otherBucket = await checkWindowRateLimit("ai:user-2:127.0.0.1", 5, 60);
    expect(otherBucket.allowed).toBe(true);
  });

  it("minimizes public /api/health telemetry and protects /api/health/deep behind authentication", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const pubRes = await getPublicHealth();
    expect(pubRes.status).toBe(200);
    const pubBody = (await pubRes.json()) as Record<string, unknown>;
    expect(pubBody).toEqual({ status: "ok" });
    expect("latencyMs" in pubBody).toBe(false);
    expect("db" in pubBody).toBe(false);

    const deepRes = await getDeepHealth(new NextRequest("http://localhost/api/health/deep"));
    expect(deepRes.status).toBe(401);
  });

  it("redacts PII and secrets in structured server logs", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    logServerEvent("info", "auth_check", {
      password: "super-secret-password",
      token: "tok-123",
      tenantId: "tenant-abc",
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const payload = String(spy.mock.calls[0]?.[0] || "");
    expect(payload).not.toContain("super-secret-password");
    expect(payload).not.toContain("tok-123");
    expect(payload).toContain("[REDACTED]");
    expect(payload).toContain("tenant-abc");
  });
});
