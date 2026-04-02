import { normalizePlanKey, type BillingPlanKey } from "@/lib/billing-plans";

export function getAllowedCheckoutPlans(): BillingPlanKey[] {
  return ["starter", "growth", "pro"];
}

export function getStripePriceIdForPlan(
  plan: string | null | undefined
): { plan: BillingPlanKey; priceId: string | null } {
  const normalized = normalizePlanKey(plan);
  const planKey: BillingPlanKey = normalized === "free" ? "pro" : normalized;
  const priceMap: Record<BillingPlanKey, string | undefined> = {
    starter: process.env.STRIPE_PRICE_STARTER,
    growth: process.env.STRIPE_PRICE_GROWTH,
    pro: process.env.STRIPE_PRICE_PRO ?? process.env.STRIPE_PRICE_ID,
  };
  return {
    plan: planKey,
    priceId: priceMap[planKey] ?? null,
  };
}

export function getPlanFromStripePriceId(
  priceId: string | null | undefined
): BillingPlanKey | null {
  if (!priceId) return null;
  const pairs: Array<[BillingPlanKey, string | undefined]> = [
    ["starter", process.env.STRIPE_PRICE_STARTER],
    ["growth", process.env.STRIPE_PRICE_GROWTH],
    ["pro", process.env.STRIPE_PRICE_PRO ?? process.env.STRIPE_PRICE_ID],
  ];
  const found = pairs.find(([, id]) => id && id === priceId);
  return found ? found[0] : null;
}

// Backward-compatible alias for existing imports.
export const derivePlanFromStripePriceId = getPlanFromStripePriceId;
