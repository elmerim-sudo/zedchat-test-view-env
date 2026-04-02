import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { organizationBilling } from "@/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

const bodySchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  stripeCustomerId: z.string().trim().min(1).max(128),
  subscriptionId: z.string().trim().min(1).max(128),
  confirm: z.boolean(),
  dryRun: z.boolean().optional(),
  forceCancelCurrent: z.boolean().optional(),
});

function isAuthorizedAuditRequest(req: Request): boolean {
  const configuredToken = String(process.env.ADMIN_AUDIT_TOKEN || "").trim();
  if (!configuredToken) return false;
  const provided = String(req.headers.get("x-admin-audit-token") || "").trim();
  return Boolean(provided && provided === configuredToken);
}

function toCustomerId(
  customer: string | Stripe.Customer | Stripe.DeletedCustomer | null
): string | null {
  if (!customer) return null;
  if (typeof customer === "string") return customer;
  return customer.id || null;
}

function isCancelableDuplicateStatus(status: Stripe.Subscription.Status) {
  return status === "active" || status === "trialing" || status === "past_due";
}

async function detectLegacyDuplicateCandidate(params: {
  stripeCustomerId: string;
  billingRowSubscriptionId: string | null;
}) {
  const billingRowSubscriptionId = String(params.billingRowSubscriptionId || "").trim();
  if (!billingRowSubscriptionId) {
    return {
      safe_to_cancel_legacy_duplicate: false,
      candidate_subscription_id: null as string | null,
    };
  }

  const subs = await stripe.subscriptions
    .list({ customer: params.stripeCustomerId, status: "all", limit: 100 })
    .catch(() => null);
  if (!subs) {
    return {
      safe_to_cancel_legacy_duplicate: false,
      candidate_subscription_id: null as string | null,
    };
  }

  const activeIds = subs.data
    .filter((sub) => ["active", "trialing", "past_due"].includes(String(sub.status || "").toLowerCase()))
    .map((sub) => sub.id);
  if (activeIds.length !== 2 || !activeIds.includes(billingRowSubscriptionId)) {
    return {
      safe_to_cancel_legacy_duplicate: false,
      candidate_subscription_id: null as string | null,
    };
  }

  const candidate = activeIds.find((id) => id !== billingRowSubscriptionId) || null;
  return {
    safe_to_cancel_legacy_duplicate: Boolean(candidate),
    candidate_subscription_id: candidate,
  };
}

export async function POST(req: Request) {
  if (!isAuthorizedAuditRequest(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const raw = await req.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  const {
    organizationId,
    stripeCustomerId,
    subscriptionId,
    confirm,
    dryRun = false,
    forceCancelCurrent = false,
  } = parsed.data;

  if (!confirm) {
    return NextResponse.json(
      { error: "Confirmation required", message: "Set confirm=true to continue." },
      { status: 400 }
    );
  }

  const [billing] = await db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.organization_id, organizationId))
    .limit(1);

  if (!billing) {
    return NextResponse.json(
      { error: "Organization billing row not found" },
      { status: 404 }
    );
  }

  const billingCustomerId = String(billing.stripe_customer_id || "").trim();
  const billingSubscriptionId = String(billing.stripe_subscription_id || "").trim() || null;
  const legacyCandidate = await detectLegacyDuplicateCandidate({
    stripeCustomerId,
    billingRowSubscriptionId: billingSubscriptionId,
  });

  if (!billingCustomerId) {
    return NextResponse.json(
      { error: "Billing row has no stripe_customer_id" },
      { status: 409 }
    );
  }

  if (billingCustomerId !== stripeCustomerId) {
    return NextResponse.json(
      {
        error: "Customer mismatch",
        message: "Provided stripeCustomerId does not match organization billing row.",
      },
      { status: 409 }
    );
  }

  const isCurrentSubscription = billingSubscriptionId === subscriptionId;
  if (isCurrentSubscription && !forceCancelCurrent) {
    return NextResponse.json(
      {
        error: "Refusing to cancel current billing subscription",
        message:
          "subscriptionId equals organization_billing.stripe_subscription_id. Use forceCancelCurrent=true only if you really intend this.",
        safe_to_cancel_legacy_duplicate: legacyCandidate.safe_to_cancel_legacy_duplicate,
        candidate_subscription_id: legacyCandidate.candidate_subscription_id,
        billing_row_subscription_id: billingSubscriptionId,
        organization_id: organizationId,
        stripe_customer_id: stripeCustomerId,
      },
      { status: 409 }
    );
  }

  const sub = await stripe.subscriptions.retrieve(subscriptionId).catch(() => null);
  if (!sub) {
    return NextResponse.json(
      { error: "Subscription not found in Stripe" },
      { status: 404 }
    );
  }

  const subscriptionCustomerId = toCustomerId(sub.customer);
  if (!subscriptionCustomerId || subscriptionCustomerId !== stripeCustomerId) {
    return NextResponse.json(
      {
        error: "Subscription/customer mismatch",
        message: "Subscription does not belong to provided workspace customer.",
      },
      { status: 409 }
    );
  }

  if (!isCancelableDuplicateStatus(sub.status)) {
    return NextResponse.json(
      {
        error: "Subscription is not in cancelable duplicate status",
        status: sub.status,
        allowed_statuses: ["active", "trialing", "past_due"],
      },
      { status: 409 }
    );
  }

  const auditLogPayload = {
    organization_id: organizationId,
    stripe_customer_id: stripeCustomerId,
    canceled_subscription_id: subscriptionId,
    billing_row_subscription_id: billingSubscriptionId,
    timestamp: new Date().toISOString(),
    dry_run: dryRun,
    force_cancel_current: forceCancelCurrent,
  };

  if (dryRun) {
    console.info("[ADMIN DUPLICATE CANCEL] Dry run", auditLogPayload);
    return NextResponse.json({
      ok: true,
      dry_run: true,
      would_cancel_subscription_id: subscriptionId,
      safe_to_cancel_legacy_duplicate: legacyCandidate.safe_to_cancel_legacy_duplicate,
      candidate_subscription_id: legacyCandidate.candidate_subscription_id,
      organization_id: organizationId,
      stripe_customer_id: stripeCustomerId,
      billing_row_subscription_id: billingSubscriptionId,
    });
  }

  await stripe.subscriptions.cancel(subscriptionId);
  console.info("[ADMIN DUPLICATE CANCEL] Subscription canceled", auditLogPayload);

  return NextResponse.json({
    ok: true,
    canceled_subscription_id: subscriptionId,
    safe_to_cancel_legacy_duplicate: legacyCandidate.safe_to_cancel_legacy_duplicate,
    candidate_subscription_id: legacyCandidate.candidate_subscription_id,
    organization_id: organizationId,
    stripe_customer_id: stripeCustomerId,
    billing_row_subscription_id: billingSubscriptionId,
  });
}
