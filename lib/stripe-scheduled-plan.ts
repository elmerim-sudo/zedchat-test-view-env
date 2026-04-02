import Stripe from "stripe";
import { derivePlanFromStripePriceId } from "@/lib/stripe-prices";
import { normalizePlanKey } from "@/lib/billing-plans";

function toIsoOrNull(unixSeconds?: number | null): string | null {
  if (!unixSeconds || Number.isNaN(unixSeconds)) return null;
  return new Date(unixSeconds * 1000).toISOString();
}

export async function resolveScheduledDowngradeFromSubscription(params: {
  stripe: Stripe;
  subscription: Stripe.Subscription;
}) {
  const scheduleRef = params.subscription.schedule;
  const scheduleId =
    typeof scheduleRef === "string"
      ? scheduleRef
      : scheduleRef && typeof scheduleRef === "object"
      ? scheduleRef.id
      : null;
  if (!scheduleId) {
    return {
      scheduledPlan: null as string | null,
      scheduledEffectiveAt: null as string | null,
    };
  }

  const schedule = await params.stripe.subscriptionSchedules
    .retrieve(scheduleId)
    .catch(() => null);
  if (!schedule || schedule.released_at || schedule.canceled_at) {
    return {
      scheduledPlan: null as string | null,
      scheduledEffectiveAt: null as string | null,
    };
  }

  const nowUnix = Math.floor(Date.now() / 1000);
  const activePhase =
    (schedule.phases || []).find((phase) => {
      const start = Number(phase.start_date || 0);
      const end = Number(phase.end_date || 0);
      if (!Number.isFinite(start) || start <= 0) return false;
      if (!Number.isFinite(end) || end <= 0) return start <= nowUnix;
      return start <= nowUnix && nowUnix < end;
    }) || null;
  const currentPeriodEnd = Number(
    (params.subscription as any).current_period_end || activePhase?.end_date || 0
  );
  if (!Number.isFinite(currentPeriodEnd) || currentPeriodEnd <= 0) {
    return {
      scheduledPlan: null as string | null,
      scheduledEffectiveAt: null as string | null,
    };
  }

  const nextPhase = (schedule.phases || []).find((phase) => {
    const phaseStart = Number(phase.start_date || 0);
    return Number.isFinite(phaseStart) && phaseStart >= currentPeriodEnd;
  });
  if (!nextPhase || !Array.isArray(nextPhase.items) || nextPhase.items.length !== 1) {
    return {
      scheduledPlan: null as string | null,
      scheduledEffectiveAt: null as string | null,
    };
  }

  const nextPriceId =
    typeof nextPhase.items[0].price === "string"
      ? nextPhase.items[0].price
      : nextPhase.items[0].price?.id || null;
  const nextPlanFromPrice = derivePlanFromStripePriceId(nextPriceId);
  const normalized = normalizePlanKey(nextPlanFromPrice);

  return {
    scheduledPlan: normalized === "free" ? null : normalized,
    scheduledEffectiveAt: toIsoOrNull(currentPeriodEnd),
  };
}
