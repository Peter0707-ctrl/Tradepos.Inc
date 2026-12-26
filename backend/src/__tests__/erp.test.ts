import http from "http";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { formatFiscalNumber, hashIdempotencyPayload, safePositiveInt } from "../erpCore";
import { verifyServiceSecret } from "../middleware/auth";

async function startTestServer() {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

describe("Enterprise Backend Service", () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    delete process.env.INTERNAL_SERVICE_SECRET;
    delete process.env.DATABASE_URL;
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it("verifies timing-safe service tokens and rejects short/missing secrets", () => {
    expect(verifyServiceSecret("abc", "short")).toBe(false);
    expect(
      verifyServiceSecret(
        "0123456789abcdef0123456789abcdef",
        "0123456789abcdef0123456789abcdef"
      )
    ).toBe(true);
    expect(
      verifyServiceSecret(
        "wrong-token-0123456789abcdef0123",
        "0123456789abcdef0123456789abcdef"
      )
    ).toBe(false);
  });

  it("formats fiscal sequential numbers and canonicalizes idempotency hashes", () => {
    expect(formatFiscalNumber("CREST", 2026, 1)).toBe("CREST-2026-00001");
    expect(formatFiscalNumber("TR", 2026, 42)).toBe("TR-2026-00042");
    expect(safePositiveInt(-3, 0)).toBe(0);

    const h1 = hashIdempotencyPayload({ b: 2, a: 1, idempotencyKey: "k1" });
    const h2 = hashIdempotencyPayload({ a: 1, b: 2, idempotencyKey: "k2" });
    expect(h1).toBe(h2);
  });

  it("serves minimal /health and enforces X-Service-Token on /api/v1/* endpoints", async () => {
    const { server, baseUrl } = await startTestServer();
    servers.push(server);

    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ status: "ok" });
    expect(healthRes.headers.get("x-powered-by")).toBeNull();

    process.env.INTERNAL_SERVICE_SECRET = "0123456789abcdef0123456789abcdef";

    const unauthRes = await fetch(`${baseUrl}/api/v1/transfers`);
    expect(unauthRes.status).toBe(401);

    const noTenantRes = await fetch(`${baseUrl}/api/v1/transfers`, {
      headers: { "X-Service-Token": "0123456789abcdef0123456789abcdef" },
    });
    expect(noTenantRes.status).toBe(403);

    const badTransferRes = await fetch(`${baseUrl}/api/v1/transfers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Service-Token": "0123456789abcdef0123456789abcdef",
        "X-Tenant-Id": "t-1",
        "X-User-Role": "OWNER",
      },
      body: JSON.stringify({
        fromBranchId: "b1",
        toBranchId: "b1",
        items: [{ productId: "p1", quantity: 2 }],
      }),
    });
    expect(badTransferRes.status).toBe(400);
  });
});
