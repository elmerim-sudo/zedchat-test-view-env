import Stripe from "stripe";
import { db } from "@/db/client";
import { organizationBilling } from "@/db/schema";
import { getPlanFromStripePriceId } from "@/lib/stripe-prices";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

const ACTIVE_AUDIT_STATUSES: Stripe.Subscription.Status[] = [
  "active",
  "trialing",
  "past_due",
];

function isActiveAuditStatus(status: Stripe.Subscription.Status): boolean {
  return ACTIVE_AUDIT_STATUSES.includes(status);
}

type BillingSeedRow = {
  organization_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan: string | null;
  subscription_status: string | null;
};

export type AuditedSubscription = {
  id: string;
  status: Stripe.Subscription.Status;
  created: number | null;
  cancel_at_period_end: boolean;
  current_period_end: number | null;
  price_id: string | null;
  inferred_plan: string | null;
};

export type DuplicateSubscriptionAuditRow = {
  organization_id: string;
  stripe_customer_id: string;
  billing_row_subscription_id: string | null;
  candidate_subscription_id: string | null;
  safe_to_cancel_legacy_duplicate: boolean;
  billing_row_plan: string | null;
  billing_row_status: string | null;
  active_subscriptions_count: number;
  active_subscriptions: AuditedSubscription[];
  primary_subscription_id: string | null;
  suspected_duplicate_subscription_ids: string[];
};

export type DuplicateSubscriptionAuditReport = {
  generated_at: string;
  scanned_workspace_customers: number;
  workspace_customers_with_duplicates: number;
  rows: DuplicateSubscriptionAuditRow[];
};

async function listCustomerSubscriptions(customerId: string): Promise<Stripe.Subscription[]> {
  const all: Stripe.Subscription[] = [];
  let startingAfter: string | undefined;

  while (true) {
    const page = await stripe.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    all.push(...page.data);
    if (!page.has_more || page.data.length === 0) break;
    const last = page.data[page.data.length - 1]?.id;
    if (!last) break;
    startingAfter = last;
  }

  return all;
}

function toAuditedSubscription(sub: Stripe.Subscription): AuditedSubscription {
  const priceId = sub.items?.data?.[0]?.price?.id ?? null;
  return {
    id: sub.id,
    status: sub.status,
    created: typeof sub.created === "number" ? sub.created : null,
    cancel_at_period_end: Boolean(sub.cancel_at_period_end),
    current_period_end:
      typeof (sub as any)?.current_period_end === "number" ? (sub as any).current_period_end : null,
    price_id: priceId,
    inferred_plan: getPlanFromStripePriceId(priceId),
  };
}

function pickPrimaryActiveSubscription(params: {
  activeSubscriptions: AuditedSubscription[];
  billingRowSubscriptionId: string | null;
}): string | null {
  const { activeSubscriptions, billingRowSubscriptionId } = params;
  if (!activeSubscriptions.length) return null;
  const billingId = String(billingRowSubscriptionId || "").trim();
  if (billingId && activeSubscriptions.some((s) => s.id === billingId)) {
    return billingId;
  }
  const sorted = activeSubscriptions
    .slice()
    .sort((a, b) => Number(b.created || 0) - Number(a.created || 0));
  return sorted[0]?.id || null;
}

export async function runDuplicateSubscriptionAudit(): Promise<DuplicateSubscriptionAuditReport> {
  const billingRows = (await db
    .select({
      organization_id: organizationBilling.organization_id,
      stripe_customer_id: organizationBilling.stripe_customer_id,
      stripe_subscription_id: organizationBilling.stripe_subscription_id,
      plan: organizationBilling.plan,
      subscription_status: organizationBilling.subscription_status,
    })
    .from(organizationBilling)) as BillingSeedRow[];

  const seededRows = billingRows.filter((row) => Boolean(String(row.stripe_customer_id || "").trim()));
  const rows: DuplicateSubscriptionAuditRow[] = [];

  for (const row of seededRows) {
    const customerId = String(row.stripe_customer_id || "").trim();
    const subscriptions = await listCustomerSubscriptions(customerId);
    const active = subscriptions
      .filter((sub) => isActiveAuditStatus(sub.status))
      .map(toAuditedSubscription);
    const primary = pickPrimaryActiveSubscription({
      activeSubscriptions: active,
      billingRowSubscriptionId: row.stripe_subscription_id,
    });
    const duplicates = active
      .map((sub) => sub.id)
      .filter((id) => id !== primary);
    const activeIds = active.map((sub) => sub.id);
    const billingRowSubscriptionId = row.stripe_subscription_id || null;
    const legacyCandidate =
      active.length === 2 &&
      billingRowSubscriptionId &&
      activeIds.includes(billingRowSubscriptionId)
        ? activeIds.find((id) => id !== billingRowSubscriptionId) || null
        : null;
    const safeToCancelLegacyDuplicate = Boolean(legacyCandidate);

    rows.push({
      organization_id: row.organization_id,
      stripe_customer_id: customerId,
      billing_row_subscription_id: billingRowSubscriptionId,
      candidate_subscription_id: legacyCandidate,
      safe_to_cancel_legacy_duplicate: safeToCancelLegacyDuplicate,
      billing_row_plan: row.plan || null,
      billing_row_status: row.subscription_status || null,
      active_subscriptions_count: active.length,
      active_subscriptions: active,
      primary_subscription_id: primary,
      suspected_duplicate_subscription_ids: duplicates,
    });
  }

  const withDuplicates = rows.filter((row) => row.active_subscriptions_count > 1).length;
  return {
    generated_at: new Date().toISOString(),
    scanned_workspace_customers: rows.length,
    workspace_customers_with_duplicates: withDuplicates,
    rows,
  };
}
