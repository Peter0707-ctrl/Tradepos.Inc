import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { detectCarrier } from "@/lib/billingCatalog";

const CLIENT_FILES_TO_CHECK = [
  "src/components/SubscriptionBillingModule.tsx",
  "src/components/AuthModal.tsx",
  "src/components/HelpSupportModule.tsx",
  "src/components/LandingPage.tsx",
  "src/lib/billingCatalog.ts",
];

const FORBIDDEN_VENDOR_TERMS = [
  "/api/pesapal",
  "pesapal",
  "azampay",
  "stripe",
  "twilio",
  "railway",
];

describe("Billing Neutrality, Carrier Detection & Brand Secrecy", () => {
  it("detects Tanzanian mobile money carriers accurately", () => {
    expect(detectCarrier("0754123456")).toBe("mpesa");
    expect(detectCarrier("+255742000111")).toBe("mpesa");
    expect(detectCarrier("0713111222")).toBe("tigopesa");
    expect(detectCarrier("0673190311")).toBe("tigopesa");
    expect(detectCarrier("0784555666")).toBe("airtel");
    expect(detectCarrier("0621444555")).toBe("halopesa");
  });

  it("does not leak third-party gateway or hosting names in client-facing components", () => {
    const rootDir = process.cwd();
    for (const relPath of CLIENT_FILES_TO_CHECK) {
      const content = readFileSync(path.join(rootDir, relPath), "utf-8").toLowerCase();
      for (const term of FORBIDDEN_VENDOR_TERMS) {
        expect(content).not.toContain(term);
      }
    }

    const billingUi = readFileSync(
      path.join(rootDir, "src/components/SubscriptionBillingModule.tsx"),
      "utf-8"
    );
    expect(billingUi).toContain("/api/billing/checkout");
    expect(billingUi).toContain("/api/billing/status");
  });
});
