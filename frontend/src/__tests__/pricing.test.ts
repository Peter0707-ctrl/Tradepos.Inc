import { describe, expect, it } from "vitest";
import { computePlanEstimate } from "@/lib/billingCatalog";
import {
  calculateAuthoritativeSubscriptionAmount,
  normalizeCycle,
  normalizePlan,
} from "@/lib/pricing";

describe("Subscription Pricing Authoritative Calculations", () => {
  it("normalizes unknown plans and invalid cycles safely", () => {
    expect(normalizePlan("unknown_tier")).toBe("STARTER");
    expect(normalizePlan("business")).toBe("BUSINESS");
    expect(normalizeCycle(3)).toBe(1);
    expect(normalizeCycle(6)).toBe(6);
    expect(normalizeCycle(12)).toBe(12);
  });

  it("computes standard monthly, semi-annual (10% off), and annual (20% off) plans", () => {
    expect(calculateAuthoritativeSubscriptionAmount("STARTER", 1).amount).toBe(20_000);
    expect(calculateAuthoritativeSubscriptionAmount("PROFESSIONAL", 1).amount).toBe(50_000);
    expect(calculateAuthoritativeSubscriptionAmount("PROFESSIONAL", 6).amount).toBe(270_000);
    expect(calculateAuthoritativeSubscriptionAmount("PROFESSIONAL", 12).amount).toBe(480_000);
    expect(calculateAuthoritativeSubscriptionAmount("BUSINESS", 1).amount).toBe(75_000);
  });

  it("calculates custom enterprise add-ons and clamps abused branch counts", () => {
    const custom = calculateAuthoritativeSubscriptionAmount("CUSTOM", 1, {
      branches: 10,
      traFiscalSync: true,
      dedicatedDb: true,
      staffTraining: true,
    });
    // Base 75k + (5 extra branches * 15k = 75k) + TRA 25k + DB 25k + 100k training = 300k
    expect(custom.amount).toBe(300_000);

    const clampedLow = calculateAuthoritativeSubscriptionAmount("CUSTOM", 1, {
      branches: -100,
    });
    expect(clampedLow.amount).toBe(75_000);

    const estimate = computePlanEstimate("BUSINESS", 12);
    expect(estimate.totalAmount).toBe(720_000);
    expect(estimate.vatAmount).toBe(Math.round(720_000 * (18 / 118)));
  });
});
