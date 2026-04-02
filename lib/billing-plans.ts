export const BILLING_PLAN_CONFIG = {
  starter: {
    key: "starter",
    label: "Starter",
    priceEur: 25,
    monthlyMessageLimit: 1000,
  },
  growth: {
    key: "growth",
    label: "Growth",
    priceEur: 39,
    monthlyMessageLimit: 2500,
  },
  pro: {
    key: "pro",
    label: "Pro",
    priceEur: 59,
    monthlyMessageLimit: 5000,
  },
} as const;

export type BillingPlanKey = keyof typeof BILLING_PLAN_CONFIG;

const LEGACY_PLAN_ALIASES: Record<string, BillingPlanKey | "free"> = {
  pro: "pro",
  starter: "starter",
  growth: "growth",
  free: "free",
  trial: "starter",
  premium: "pro",
};

export function normalizeBillingPlan(plan: string | null | undefined): BillingPlanKey | "free" {
  const raw = String(plan || "").trim().toLowerCase();
  return LEGACY_PLAN_ALIASES[raw] ?? "free";
}

// Backward-compatible alias for existing imports.
export const normalizePlanKey = normalizeBillingPlan;

export function getPlanConfig(plan: string | null | undefined) {
  const normalized = normalizePlanKey(plan);
  if (normalized === "free") return null;
  return BILLING_PLAN_CONFIG[normalized];
}

export function getMonthlyMessageLimitForPlan(plan: string | null | undefined): number {
  return getPlanConfig(plan)?.monthlyMessageLimit ?? 0;
}

export function isPaidPlan(plan: string | null | undefined): boolean {
  return normalizePlanKey(plan) !== "free";
}

export function getPlanDisplayName(plan: string | null | undefined): string {
  const normalized = normalizePlanKey(plan);
  if (normalized === "free") return "Free";
  return BILLING_PLAN_CONFIG[normalized].label;
}

export function getAllPaidPlans() {
  return Object.values(BILLING_PLAN_CONFIG);
}

const PLAN_TIER_RANK: Record<BillingPlanKey | "free", number> = {
  free: 0,
  starter: 1,
  growth: 2,
  pro: 3,
};

export function getBillingPlanTier(plan: string | null | undefined): number {
  const normalized = normalizePlanKey(plan);
  return PLAN_TIER_RANK[normalized];
}

export function compareBillingPlanTier(
  currentPlan: string | null | undefined,
  nextPlan: string | null | undefined
): -1 | 0 | 1 {
  const currentRank = getBillingPlanTier(currentPlan);
  const nextRank = getBillingPlanTier(nextPlan);
  if (nextRank > currentRank) return 1;
  if (nextRank < currentRank) return -1;
  return 0;
}
