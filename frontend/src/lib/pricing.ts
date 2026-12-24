export type SubscriptionPlan =
  | "STARTER"
  | "PROFESSIONAL"
  | "BUSINESS"
  | "ENTERPRISE"
  | "CUSTOM";

export type BillingCycleMonths = 1 | 6 | 12;

export interface CustomPlanOptions {
  branches?: number;
  traFiscalSync?: boolean;
  dedicatedDb?: boolean;
  staffTraining?: boolean;
}

export function normalizePlan(plan: unknown): SubscriptionPlan {
  const upper = String(plan || "STARTER").toUpperCase();
  if (
    upper === "STARTER" ||
    upper === "PROFESSIONAL" ||
    upper === "BUSINESS" ||
    upper === "ENTERPRISE" ||
    upper === "CUSTOM"
  ) {
    return upper;
  }
  return "STARTER";
}

export function normalizeCycle(months: unknown): BillingCycleMonths {
  const n = Number(months);
  if (n === 6 || n === 12) return n;
  return 1;
}

export function calculateAuthoritativeSubscriptionAmount(
  planInput: unknown,
  monthsInput: unknown,
  custom?: CustomPlanOptions
): {
  plan: SubscriptionPlan;
  months: BillingCycleMonths;
  monthlyBase: number;
  discountPercent: number;
  amount: number;
} {
  const plan = normalizePlan(planInput);
  const months = normalizeCycle(monthsInput);

  let monthlyBase = 50_000;
  switch (plan) {
    case "STARTER":
      monthlyBase = 20_000;
      break;
    case "PROFESSIONAL":
      monthlyBase = 50_000;
      break;
    case "BUSINESS":
      monthlyBase = 75_000;
      break;
    case "ENTERPRISE":
    case "CUSTOM": {
      const requestedBranches = Math.min(200, Math.max(5, Number(custom?.branches) || 5));
      const extraBranches = Math.max(0, requestedBranches - 5);
      monthlyBase = 75_000 + extraBranches * 15_000;
      if (custom?.traFiscalSync) monthlyBase += 25_000;
      if (custom?.dedicatedDb) monthlyBase += 25_000;
      break;
    }
  }

  const discountPercent = months === 12 ? 20 : months === 6 ? 10 : 0;
  const subtotal = monthlyBase * months;
  const discount = Math.round(subtotal * (discountPercent / 100));
  const oneTime =
    (plan === "CUSTOM" || plan === "ENTERPRISE") && Boolean(custom?.staffTraining)
      ? 100_000
      : 0;

  return {
    plan,
    months,
    monthlyBase,
    discountPercent,
    amount: Math.max(20_000, subtotal - discount + oneTime),
  };
}
