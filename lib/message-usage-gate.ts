import {
  getMonthlyMessageLimitForPlan,
  normalizeBillingPlan,
  type BillingPlanKey,
} from "@/lib/billing-plans";
import type { OrganizationUsageRow } from "@/lib/message-usage";

export type MessageUsageStatus = {
  plan: string | null | undefined;
  normalizedPlan: BillingPlanKey | "free";
  limit: number;
  used: number;
  remaining: number;
  overLimit: boolean;
  usagePercent: number;
};

export function getOrganizationMessageUsageStatus(params: {
  plan: string | null | undefined;
  usage: OrganizationUsageRow | null | undefined;
}): MessageUsageStatus {
  const normalizedPlan = normalizeBillingPlan(params.plan);
  const limit = getMonthlyMessageLimitForPlan(normalizedPlan);
  const used = Number(params.usage?.total_message_count ?? 0);
  const remaining = Math.max(0, limit - used);
  const overLimit = used >= limit;
  const usagePercent =
    limit > 0 ? Math.max(0, Math.min(100, Math.round((used / limit) * 100))) : 0;
  return {
    plan: params.plan,
    normalizedPlan,
    limit,
    used,
    remaining,
    overLimit,
    usagePercent,
  };
}

export function canOrganizationSendMessage(params: {
  plan: string | null | undefined;
  usage: OrganizationUsageRow | null | undefined;
}): boolean {
  return !getOrganizationMessageUsageStatus(params).overLimit;
}

export function getRemainingMessagesThisPeriod(params: {
  plan: string | null | undefined;
  usage: OrganizationUsageRow | null | undefined;
}): number {
  return getOrganizationMessageUsageStatus(params).remaining;
}

export function isOrganizationOverMessageLimit(params: {
  plan: string | null | undefined;
  usage: OrganizationUsageRow | null | undefined;
}): boolean {
  return getOrganizationMessageUsageStatus(params).overLimit;
}
