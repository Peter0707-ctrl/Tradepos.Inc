import {
  calculateAuthoritativeSubscriptionAmount,
  type BillingCycleMonths,
  type CustomPlanOptions,
  type SubscriptionPlan,
} from "./pricing";

export type PlanType = SubscriptionPlan;
export type BillingCycle = BillingCycleMonths;
export type MobileCarrier = "mpesa" | "tigopesa" | "airtel" | "halopesa";

export interface CustomConfig extends CustomPlanOptions {
  branches: number;
  traFiscalSync: boolean;
  dedicatedDb: boolean;
  staffTraining: boolean;
}

export interface PlanEstimate {
  plan: PlanType;
  months: BillingCycle;
  monthlyBase: number;
  discountPercent: number;
  totalAmount: number;
  vatAmount: number;
}

export interface PlanCatalogEntry {
  id: PlanType;
  titleEn: string;
  titleSw: string;
  monthlyTzs: number;
  maxBranchesLabel: string;
}

export const PLAN_CATALOG: readonly PlanCatalogEntry[] = [
  {
    id: "STARTER",
    titleEn: "Starter",
    titleSw: "Kifurushi cha Mwanzo",
    monthlyTzs: 20_000,
    maxBranchesLabel: "1 Branch",
  },
  {
    id: "PROFESSIONAL",
    titleEn: "Professional",
    titleSw: "Biashara Inayokua",
    monthlyTzs: 50_000,
    maxBranchesLabel: "Up to 3 Branches",
  },
  {
    id: "BUSINESS",
    titleEn: "Business",
    titleSw: "Biashara Kubwa",
    monthlyTzs: 75_000,
    maxBranchesLabel: "Up to 5 Branches",
  },
  {
    id: "CUSTOM",
    titleEn: "Enterprise Custom",
    titleSw: "Kifurushi Maalum",
    monthlyTzs: 75_000,
    maxBranchesLabel: "5+ Branches",
  },
];

/** Infers Tanzanian mobile money network from local MSISDN prefix. */
export function detectCarrier(phoneStr: string): MobileCarrier {
  let clean = phoneStr.replace(/\D/g, "");
  if (clean.startsWith("255")) {
    clean = "0" + clean.slice(3);
  }
  const prefix = clean.substring(0, 3);
  if (["074", "075", "076"].includes(prefix)) return "mpesa";
  if (["071", "065", "067", "077"].includes(prefix)) return "tigopesa";
  if (["078", "068", "069"].includes(prefix)) return "airtel";
  if (["062", "061"].includes(prefix)) return "halopesa";
  return "mpesa";
}

export function getCycleDiscountPercent(cycle: BillingCycle): number {
  if (cycle === 6) return 10;
  if (cycle === 12) return 20;
  return 0;
}

export function computePlanEstimate(
  plan: PlanType,
  cycle: BillingCycle,
  custom?: CustomPlanOptions
): PlanEstimate {
  const priced = calculateAuthoritativeSubscriptionAmount(plan, cycle, custom);
  return {
    plan: priced.plan,
    months: priced.months,
    monthlyBase: priced.monthlyBase,
    discountPercent: priced.discountPercent,
    totalAmount: priced.amount,
    vatAmount: Math.round(priced.amount * (18 / 118)),
  };
}
