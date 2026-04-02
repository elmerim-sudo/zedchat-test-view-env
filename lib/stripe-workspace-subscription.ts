import Stripe from "stripe";
import { getPlanFromStripePriceId } from "@/lib/stripe-prices";

const BILLABLE_STATUSES: Stripe.Subscription.Status[] = [
  "active",
  "trialing",
  "past_due",
];

function isBillableStatus(status: Stripe.Subscription.Status): boolean {
  return BILLABLE_STATUSES.includes(status);
}

export async function listActiveWorkspaceSubscriptions(
  stripe: Stripe,
  customerId: string
): Promise<Stripe.Subscription[]> {
  const id = String(customerId || "").trim();
  if (!id) return [];

  const all: Stripe.Subscription[] = [];
  let startingAfter: string | undefined;

  while (true) {
    const page = await stripe.subscriptions.list({
      customer: id,
      status: "all",
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    for (const sub of page.data) {
      if (isBillableStatus(sub.status)) {
        all.push(sub);
      }
    }
    if (!page.has_more || page.data.length === 0) break;
    startingAfter = page.data[page.data.length - 1]?.id;
    if (!startingAfter) break;
  }

  return all;
}

export const getActiveWorkspaceSubscriptions = listActiveWorkspaceSubscriptions;

export function getPrimaryWorkspaceSubscription(params: {
  subscriptions: Stripe.Subscription[];
  organizationId: string;
  preferredSubscriptionId?: string | null;
}): Stripe.Subscription | null {
  const { subscriptions, organizationId, preferredSubscriptionId } = params;
  if (subscriptions.length === 0) return null;

  const preferred = String(preferredSubscriptionId || "").trim();
  if (preferred) {
    const preferredMatch = subscriptions.find((sub) => sub.id === preferred);
    if (preferredMatch) return preferredMatch;
  }

  const orgId = String(organizationId || "").trim();
  const metadataMatches = subscriptions.filter((sub) => {
    const md = (sub.metadata || {}) as Record<string, string>;
    const subOrg = String(
      md.organization_id || md.organizationId || md.workspace_id || md.workspaceId || ""
    ).trim();
    return Boolean(subOrg && subOrg === orgId);
  });
  if (metadataMatches.length === 1) {
    return metadataMatches[0];
  }
  if (metadataMatches.length > 1) {
    console.warn("[STRIPE SUB] Multiple metadata-matched active subscriptions; selecting newest", {
      organizationId: orgId,
      subscriptionIds: metadataMatches.map((sub) => sub.id),
    });
    return metadataMatches.sort((a, b) => (b.created ?? 0) - (a.created ?? 0))[0];
  }

  if (subscriptions.length > 1) {
    console.warn("[STRIPE SUB] Multiple active subscriptions found; selecting newest", {
      organizationId: orgId,
      subscriptionIds: subscriptions.map((sub) => sub.id),
    });
  }
  return subscriptions.sort((a, b) => (b.created ?? 0) - (a.created ?? 0))[0];
}

export function ensureSingleWorkspaceSubscription(params: {
  subscriptions: Stripe.Subscription[];
  organizationId: string;
  preferredSubscriptionId?: string | null;
}): { primary: Stripe.Subscription | null; activeCount: number } {
  const primary = getPrimaryWorkspaceSubscription(params);
  const activeCount = params.subscriptions.length;
  if (activeCount > 1) {
    console.warn("[STRIPE SUB] Workspace customer has multiple active subscriptions", {
      organizationId: params.organizationId,
      activeCount,
      subscriptionIds: params.subscriptions.map((sub) => sub.id),
    });
  }
  return { primary, activeCount };
}

export const analyzeWorkspaceSubscriptionsForCustomer = ensureSingleWorkspaceSubscription;

export function getPlanFromWorkspaceSubscription(
  subscription: Stripe.Subscription | null
): "starter" | "growth" | "pro" | null {
  const priceId = subscription?.items?.data?.[0]?.price?.id ?? null;
  return getPlanFromStripePriceId(priceId);
}
