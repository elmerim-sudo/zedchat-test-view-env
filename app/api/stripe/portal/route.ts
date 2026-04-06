import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { organizationBilling, user } from "@/db/schema";
import {
  resolveActiveOrganizationContext,
  userHasOrganizationAccess,
} from "@/lib/organization-context";
import {
  tryBackfillWorkspaceStripeCustomerFromSubscription,
} from "@/lib/stripe-workspace-customer";
import { eq, sql } from "drizzle-orm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

function getCanonicalAppUrl() {
  const raw = process.env.NEXT_PUBLIC_APP_URL || "https://zedchat.app";
  return raw.replace(/\/$/, "");
}

async function resolvePortalConfigurationWithCancellation() {
  const configuredId = String(
    process.env.STRIPE_BILLING_PORTAL_CONFIGURATION_ID || ""
  ).trim();
  if (configuredId) {
    const config = await stripe.billingPortal.configurations
      .retrieve(configuredId)
      .catch(() => null);
    if (config?.active && config?.features?.subscription_cancel?.enabled) {
      return config;
    }
    console.warn("[STRIPE PORTAL] Config from env does not allow cancellation, ignoring", {
      configuredId,
      active: config?.active ?? null,
      cancelEnabled: config?.features?.subscription_cancel?.enabled ?? null,
    });
  }

  const existing = await stripe.billingPortal.configurations
    .list({ active: true, limit: 20 })
    .catch(() => null);
  const match = existing?.data?.find(
    (cfg) => cfg?.features?.subscription_cancel?.enabled
  );
  if (match?.id) return match;

  const created = await stripe.billingPortal.configurations.create({
    business_profile: {
      privacy_policy_url: `${getCanonicalAppUrl()}/privacy`,
      terms_of_service_url: `${getCanonicalAppUrl()}/terms`,
    },
    features: {
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      customer_update: {
        enabled: true,
        allowed_updates: ["address", "email", "name", "tax_id"],
      },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: { enabled: false },
    },
  });
  return created;
}

export async function POST(req: Request) {
  let resolvedOrganizationId: string | null = null;
  let resolvedStripeCustomerId: string | null = null;
  let usedPortalConfigurationId: string | null = null;
  let hasActiveSubscriptionForCustomer = false;
  try {
    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const orgCtx = await resolveActiveOrganizationContext();
    if (!orgCtx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [existingUser] = await db
      .select()
      .from(user)
      .where(eq(user.email, orgCtx.userEmail))
      .limit(1);
    const requestedOrganizationId = String(
      body?.organizationId || body?.workspaceId || ""
    ).trim();
    const canUseRequestedOrg = requestedOrganizationId
      ? await userHasOrganizationAccess(orgCtx.userEmail, requestedOrganizationId)
      : false;
    const organizationId =
      (canUseRequestedOrg ? requestedOrganizationId : null) ||
      orgCtx.activeOrganizationId ||
      existingUser?.organization_id ||
      null;
    resolvedOrganizationId = organizationId;
    if (!organizationId) {
      return NextResponse.json(
        { error: "Missing active organization" },
        { status: 400 }
      );
    }

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "organization_billing" (
        "organization_id" text PRIMARY KEY,
        "stripe_customer_id" text,
        "stripe_subscription_id" text,
        "plan" text NOT NULL DEFAULT 'free',
        "subscription_status" text,
        "trial_end" text,
        "current_period_end" text,
        "cancel_at_period_end" boolean DEFAULT false,
        "activated_at" text,
        "deactivated_at" text,
        "created_at" text DEFAULT now()
      );
    `);
    const [billing] = await db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.organization_id, organizationId))
      .limit(1);

    const status = String(billing?.subscription_status || "").toLowerCase().trim();
    const hasSubscriptionContext =
      Boolean(billing?.stripe_subscription_id) ||
      status === "active" ||
      status === "past_due" ||
      status === "unpaid" ||
      status === "canceled";

    let stripeCustomerId = billing?.stripe_customer_id
      ? String(billing.stripe_customer_id).trim()
      : "";
    resolvedStripeCustomerId = stripeCustomerId || null;

    if (
      !stripeCustomerId &&
      billing?.stripe_subscription_id &&
      hasSubscriptionContext
    ) {
      stripeCustomerId =
        (await tryBackfillWorkspaceStripeCustomerFromSubscription({
          organizationId,
          stripeSubscriptionId: String(billing.stripe_subscription_id),
        })) || "";
      resolvedStripeCustomerId = stripeCustomerId || null;
    }

    if (!stripeCustomerId || !hasSubscriptionContext) {
      return NextResponse.json(
        {
          error: "No billing customer found for this workspace",
          message:
            "This workspace does not have a Stripe billing profile yet, or billing data is still syncing.",
        },
        { status: 409 }
      );
    }

    const appUrl = getCanonicalAppUrl();
    const portalConfiguration = await resolvePortalConfigurationWithCancellation();
    const portalConfigurationId = portalConfiguration.id;
    usedPortalConfigurationId = portalConfigurationId;

    const allSubs = await stripe.subscriptions
      .list({ customer: stripeCustomerId, status: "all", limit: 100 })
      .catch(() => null);
    const activeSubs =
      allSubs?.data?.filter((sub) => {
        const statusValue = String(sub.status || "").toLowerCase();
        return statusValue === "active" || statusValue === "trialing" || statusValue === "past_due";
      }) || [];
    hasActiveSubscriptionForCustomer = activeSubs.length > 0;
    const preferredSubId = String(billing?.stripe_subscription_id || "").trim() || null;
    const cancelTargetSub =
      activeSubs.find((sub) => sub.id === preferredSubId) || activeSubs[0] || null;
    let releasedScheduleId: string | null = null;
    if (cancelTargetSub) {
      const scheduleRef = cancelTargetSub.schedule;
      const scheduleId =
        typeof scheduleRef === "string"
          ? scheduleRef
          : scheduleRef && typeof scheduleRef === "object"
          ? scheduleRef.id
          : null;
      if (scheduleId) {
        await stripe.subscriptionSchedules.release(scheduleId).catch(() => null);
        releasedScheduleId = scheduleId;
      }
    }

    console.info("[STRIPE PORTAL] Creating billing portal session", {
      organizationId,
      stripeCustomerId,
      stripeSubscriptionId: billing?.stripe_subscription_id || null,
      portalConfigurationId,
      portalConfigurationActive: portalConfiguration.active,
      portalSubscriptionCancelEnabled:
        portalConfiguration.features?.subscription_cancel?.enabled ?? null,
      portalSubscriptionCancelMode:
        portalConfiguration.features?.subscription_cancel?.mode ?? null,
      portalSubscriptionUpdateEnabled:
        portalConfiguration.features?.subscription_update?.enabled ?? null,
      portalPaymentMethodUpdateEnabled:
        portalConfiguration.features?.payment_method_update?.enabled ?? null,
      portalIsDefault: (portalConfiguration as any)?.is_default ?? null,
      customerSubscriptions:
        allSubs?.data?.map((sub) => ({
          id: sub.id,
          status: sub.status,
          cancel_at_period_end: sub.cancel_at_period_end,
          collection_method: sub.collection_method,
          livemode: sub.livemode,
          current_period_end: (sub as any)?.current_period_end || null,
        })) || [],
      cancelTargetSubscriptionId: cancelTargetSub?.id || null,
      releasedScheduleId,
    });

    const sessionParams: Stripe.BillingPortal.SessionCreateParams = {
      customer: stripeCustomerId,
      return_url: `${appUrl}/dashboard/settings?stripe=portal_return`,
      configuration: portalConfigurationId,
    };
    const shouldUseCancelFlow =
      Boolean(cancelTargetSub) && !Boolean(cancelTargetSub?.cancel_at_period_end);
    if (shouldUseCancelFlow && cancelTargetSub) {
      sessionParams.flow_data = {
        type: "subscription_cancel",
        subscription_cancel: {
          subscription: cancelTargetSub.id,
        },
      };
    }

    let portalSession: Stripe.BillingPortal.Session;
    try {
      portalSession = await stripe.billingPortal.sessions.create(sessionParams);
    } catch (portalCreateError: unknown) {
      const retryWithoutCancelFlow =
        shouldUseCancelFlow &&
        portalCreateError instanceof Error &&
        /already set to be canceled at period end/i.test(portalCreateError.message || "");
      if (retryWithoutCancelFlow) {
        const retryParams: Stripe.BillingPortal.SessionCreateParams = {
          customer: stripeCustomerId,
          return_url: `${appUrl}/dashboard/settings?stripe=portal_return`,
          configuration: portalConfigurationId,
        };
        portalSession = await stripe.billingPortal.sessions.create(retryParams);
      } else {
      const stripeErr = portalCreateError as {
        message?: string;
        code?: string;
        type?: string;
        statusCode?: number;
        raw?: unknown;
      };
      console.error("[STRIPE PORTAL ERROR] session create failed", {
        organizationId,
        stripeCustomerId,
        stripeSubscriptionId: billing?.stripe_subscription_id || null,
        portalConfigurationId,
        hasActiveSubscriptionForCustomer,
        stripeError: {
          message: stripeErr?.message || null,
          code: stripeErr?.code || null,
          type: stripeErr?.type || null,
          statusCode: stripeErr?.statusCode || null,
          raw: stripeErr?.raw || null,
        },
      });
      return NextResponse.json(
        {
          error: "Portal request failed",
          message: stripeErr?.message || "Unknown Stripe error",
          code: stripeErr?.code || null,
          type: stripeErr?.type || null,
          statusCode: stripeErr?.statusCode || null,
          workspace_id: organizationId || null,
          stripe_customer_id: stripeCustomerId || null,
          portal_configuration_id: portalConfigurationId || null,
        },
        { status: 500 }
      );
      }
    }

    return NextResponse.json({ url: portalSession.url });
  } catch (err: any) {
    const stripeErr = err as {
      message?: string;
      code?: string;
      type?: string;
      statusCode?: number;
      raw?: unknown;
    };
    console.error("[STRIPE PORTAL ERROR] request failed", {
      organizationId: resolvedOrganizationId,
      stripeCustomerId: resolvedStripeCustomerId,
      portalConfigurationId: usedPortalConfigurationId,
      hasActiveSubscriptionForCustomer,
      stripeError: {
        message: stripeErr?.message || null,
        code: stripeErr?.code || null,
        type: stripeErr?.type || null,
        statusCode: stripeErr?.statusCode || null,
        raw: stripeErr?.raw || null,
      },
    });
    return NextResponse.json(
      {
        error: "Portal request failed",
        message: stripeErr?.message || "Unknown Stripe error",
        code: stripeErr?.code || null,
        type: stripeErr?.type || null,
        statusCode: stripeErr?.statusCode || null,
        workspace_id: resolvedOrganizationId || null,
        stripe_customer_id: resolvedStripeCustomerId || null,
        portal_configuration_id: usedPortalConfigurationId || null,
      },
      { status: 500 }
    );
  }
}