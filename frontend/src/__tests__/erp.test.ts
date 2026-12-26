import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { GET as getReportSummary } from "@/app/api/reports/summary/route";
import { GET as getTransfers, POST as postTransfer } from "@/app/api/transfers/route";
import {
  computeTaxBreakdown,
  formatFiscalNumber,
  hashIdempotencyPayload,
} from "@/lib/erp";
import { generateIdempotencyKey } from "@/lib/offlineQueue";

describe("Enterprise ERP Primitives, VAT, Sequences, Idempotency & Transfers", () => {
  it("formats monotonic tenant fiscal numbers cleanly", () => {
    expect(formatFiscalNumber("CREST", 2026, 1)).toBe("CREST-2026-00001");
    expect(formatFiscalNumber("PO", 2026, 12)).toBe("PO-2026-00012");
    expect(formatFiscalNumber("TR", 2026, 98765)).toBe("TR-2026-98765");
  });

  it("computes authoritative VAT and discounts cleanly", () => {
    const withTax = computeTaxBreakdown(10_000, 2_000, 18, true);
    expect(withTax.subtotal).toBe(10_000);
    expect(withTax.discount).toBe(2_000);
    expect(withTax.taxableAmount).toBe(8_000);
    expect(withTax.tax).toBe(1_440);
    expect(withTax.total).toBe(9_440);

    const noTax = computeTaxBreakdown(10_000, 25_000, 18, false);
    expect(noTax.discount).toBe(10_000);
    expect(noTax.tax).toBe(0);
    expect(noTax.total).toBe(0);
  });

  it("generates stable canonical hashes and unique idempotency keys", () => {
    const h1 = hashIdempotencyPayload({ items: [{ b: 2, a: 1 }], idempotencyKey: "k1" });
    const h2 = hashIdempotencyPayload({ items: [{ a: 1, b: 2 }], idempotencyKey: "k2" });
    expect(h1).toBe(h2);

    const kA = generateIdempotencyKey("sale");
    const kB = generateIdempotencyKey("sale");
    expect(kA.startsWith("sale-")).toBe(true);
    expect(kA).not.toBe(kB);
  });

  it("protects /api/transfers and /api/reports/summary behind authentication", async () => {
    const trGet = await getTransfers(new NextRequest("http://localhost/api/transfers"));
    expect(trGet.status).toBe(401);

    const trPost = await postTransfer(
      new NextRequest("http://localhost/api/transfers", { method: "POST" })
    );
    expect(trPost.status).toBe(401);

    const sumGet = await getReportSummary(
      new NextRequest("http://localhost/api/reports/summary")
    );
    expect(sumGet.status).toBe(401);
  });
});
