import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { organizationBilling, user } from "@/db/schema";
import { resolveActiveOrganizationContext, userHasOrganizationAccess } from "@/lib/organization-context";
import { eq, sql } from "drizzle-orm";
import {
  compareBillingPlanTier,
  normalizePlanKey,
  type BillingPlanKey,
} from "@/lib/billing-plans";
import {
  derivePlanFromStripePriceId,
  getAllowedCheckoutPlans,
  getStripePriceIdForPlan,
} from "@/lib/stripe-prices";
import { assertCriticalServerEnv } from "@/lib/security/critical-env";
import { getWorkspaceStripeCustomerId } from "@/lib/stripe-workspace-customer";
import {
  ensureSingleWorkspaceSubscription,
  listActiveWorkspaceSubscriptions,
} from "@/lib/stripe-workspace-subscription";
import {
  ensureBillingScheduleTable,
  syncWorkspaceSubscriptionFromStripe,
  upsertBillingScheduledPlan,
} from "@/lib/stripe-workspace-sync";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
assertCriticalServerEnv();

function toIsoOrNull(unixSeconds?: number | null): string | null {
  if (!unixSeconds || Number.isNaN(unixSeconds)) return null;
  return new Date(unixSeconds * 1000).toISOString();
}

const changePlanBodySchema = z.object({
  plan: z.string().trim().min(1).max(40),
  organizationId: z.string().trim().min(1).max(128).optional(),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  activeWorkspaceOrgIdUI: z.string().trim().min(1).max(128).optional(),
});

export async function POST(req: Request) {
  try {
    const raw = await req.json().catch(() => ({}));
    const parsed = changePlanBodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    const body = parsed.data;

    const orgCtx = await resolveActiveOrganizationContext();
    if (!orgCtx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [existingUser] = await db
      .select()
      .from(user)
      .where(eq(user.email, orgCtx.userEmail))
      .limit(1);
    if (!existingUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const requestedOrganizationId = String(body.organizationId || body.workspaceId || "").trim();
    const canUseRequestedOrg = requestedOrganizationId
      ? await userHasOrganizationAccess(orgCtx.userEmail, requestedOrganizationId)
      : false;
    const organizationId =
      (canUseRequestedOrg ? requestedOrganizationId : null) ||
      orgCtx.activeOrganizationId ||
      existingUser.organization_id ||
      null;
    if (!organizationId) {
      return NextResponse.json({ error: "Missing active organization" }, { status: 400 });
    }

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "organization_billing" (
        "organization_id" text PRIMARY KEY,
        "stripe_customer_id" text,
        "stripe_subscription_id" text,
        "plan" text NOT NULL DEFAULT 'free',
        "subscription_status" text,
        "vat_status" text,
        "vat_id" text,
        "vat_tax_rate_id" text,
        "trial_end" text,
        "current_period_end" text,
        "cancel_at_period_end" boolean DEFAULT false,
        "activated_at" text,
        "deactivated_at" text,
        "created_at" text DEFAULT now()
      );
    `);
    await ensureBillingScheduleTable();

    const [billing] = await db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.organization_id, organizationId))
      .limit(1);

    let customerId =
      String(billing?.stripe_customer_id || "").trim() ||
      (await getWorkspaceStripeCustomerId(organizationId)) ||
      null;

    if (!customerId) {
      return NextResponse.json(
        {
          error: "No Stripe customer for this workspace",
          use_checkout: true,
          message: "Use checkout to start a subscription for this workspace.",
        },
        { status: 409 }
      );
    }

    const selectedPlanNormalized = normalizePlanKey(body.plan);
    const allowedPlans = getAllowedCheckoutPlans();
    if (
      selectedPlanNormalized === "free" ||
      !allowedPlans.includes(selectedPlanNormalized)
    ) {
      return NextResponse.json(
        { error: "Invalid plan", allowed_plans: allowedPlans },
        { status: 400 }
      );
    }
    const selectedPlan = selectedPlanNormalized as BillingPlanKey;
    const { priceId } = getStripePriceIdForPlan(selectedPlan);
    if (!priceId) {
      return NextResponse.json({ error: "Missing Stripe price id for selected plan" }, { status: 500 });
    }

    const activeSubs = await listActiveWorkspaceSubscriptions(stripe, customerId);
    const { primary, activeCount } = ensureSingleWorkspaceSubscription({
      subscriptions: activeSubs,
      organizationId,
      preferredSubscriptionId: billing?.stripe_subscription_id ?? null,
    });
    if (activeCount > 1) {
      return NextResponse.json(
        {
          error: "Multiple active subscriptions detected for workspace customer",
          code: "DUPLICATE_ACTIVE_SUBSCRIPTIONS",
          message: "Resolve duplicate subscriptions before in-place plan switch.",
        },
        { status: 409 }
      );
    }
    if (!primary) {
      return NextResponse.json(
        {
          error: "No active subscription for this workspace",
          use_checkout: true,
          message: "Use checkout to start a subscription for this workspace.",
        },
        { status: 409 }
      );
    }

    const subscription = await stripe.subscriptions
      .retrieve(primary.id)
      .catch(() => null);
    if (!subscription) {
      return NextResponse.json({ error: "Subscription not found in Stripe" }, { status: 404 });
    }

    const subscriptionCustomerId =
      typeof subscription.customer === "string"
        ? subscription.customer
        : subscription.customer?.id || null;
    if (customerId && subscriptionCustomerId && customerId !== subscriptionCustomerId) {
      return NextResponse.json(
        { error: "Subscription customer mismatch", code: "SUBSCRIPTION_CUSTOMER_MISMATCH" },
        { status: 409 }
      );
    }
    customerId = subscriptionCustomerId || customerId;

    const subscriptionItems = Array.isArray(subscription.items?.data)
      ? subscription.items.data
      : [];
    if (subscriptionItems.length !== 1) {
      console.warn("[STRIPE CHANGE PLAN] Invalid subscription item count for in-place update", {
        organizationId,
        customerId,
        subscriptionId: subscription.id,
        itemCount: subscriptionItems.length,
        itemIds: subscriptionItems.map((item) => item.id),
      });
      return NextResponse.json(
        {
          error: "Cannot switch plan for multi-item subscription",
          code: "SUBSCRIPTION_ITEM_COUNT_UNSUPPORTED",
          message: "Workspace subscriptions must contain exactly one item for plan switch.",
        },
        { status: 409 }
      );
    }

    const subscriptionItem = subscriptionItems[0];
    const currentPriceId = String(subscriptionItem.price?.id || "").trim();
    if (!currentPriceId) {
      return NextResponse.json(
        { error: "Current subscription price id missing", code: "MISSING_CURRENT_PRICE_ID" },
        { status: 409 }
      );
    }
    const currentPlanFromPrice = derivePlanFromStripePriceId(currentPriceId);
    const effectiveCurrentPlan = normalizePlanKey(
      currentPlanFromPrice || billing?.plan || null
    );
    if (currentPriceId === priceId || effectiveCurrentPlan === selectedPlan) {
      return NextResponse.json({
        ok: true,
        noop: true,
        plan: selectedPlan,
        message: "Already on this plan",
        subscription_id: subscription.id,
      });
    }

    const changeDirection = compareBillingPlanTier(effectiveCurrentPlan, selectedPlan);
    if (changeDirection === 1) {
      const scheduleRef = subscription.schedule;
      const scheduleId =
        typeof scheduleRef === "string"
          ? scheduleRef
          : scheduleRef && typeof scheduleRef === "object"
          ? scheduleRef.id
          : null;
      if (scheduleId) {
        await stripe.subscriptionSchedules.release(scheduleId).catch(() => null);
      }
      try {
        await stripe.subscriptions.update(subscription.id, {
          items: [{ id: subscriptionItem.id, price: priceId }],
          proration_behavior: "always_invoice",
        });
      } catch (updateError: unknown) {
        const stripeErr = updateError as {
          message?: string;
          code?: string;
          type?: string;
          statusCode?: number;
          raw?: unknown;
        };
        console.error("[STRIPE CHANGE PLAN] in-place subscription update failed", {
          organizationId,
          subscriptionId: subscription.id,
          subscriptionItemId: subscriptionItem.id,
          currentPriceId,
          newPriceId: priceId,
          selectedPlan,
          customerId,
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
            error: "Change plan failed",
            message: stripeErr?.message || "Unknown Stripe error",
            code: stripeErr?.code || null,
            type: stripeErr?.type || null,
            statusCode: stripeErr?.statusCode || null,
          },
          { status: Number(stripeErr?.statusCode || 500) }
        );
      }
      const updatedSubscription = await stripe.subscriptions.retrieve(subscription.id);
      await syncWorkspaceSubscriptionFromStripe({
        eventType: "subscription.manual_upgrade",
        eventId: `manual_upgrade_${subscription.id}_${Date.now()}`,
        subscription: updatedSubscription,
        sessionId: null,
        customerId,
        fallbackStatus: "active",
      });
      await upsertBillingScheduledPlan({
        organizationId,
        scheduledPlan: null,
        scheduledPlanEffectiveAt: null,
      });

      console.info("[STRIPE CHANGE PLAN] Immediate upgrade completed", {
        organizationId,
        customerId,
        subscriptionId: subscription.id,
        subscriptionItemId: subscriptionItem.id,
        fromPlan: effectiveCurrentPlan,
        toPlan: selectedPlan,
        fromPriceId: currentPriceId,
        toPriceId: priceId,
      });

      return NextResponse.json({
        ok: true,
        plan: selectedPlan,
        in_place_update: true,
        downgrade_scheduled: false,
        subscription_id: subscription.id,
        message: "Plan updated. Billing details will refresh shortly.",
      });
    }

    const scheduleRef = subscription.schedule;
    const existingScheduleId =
      typeof scheduleRef === "string"
        ? scheduleRef
        : scheduleRef && typeof scheduleRef === "object"
        ? scheduleRef.id
        : null;
    if (existingScheduleId) {
      await stripe.subscriptionSchedules.release(existingScheduleId).catch(() => null);
    }

    const fallbackCurrentPeriodEnd = Number(
      (subscription as any).current_period_end ||
        (subscription as any)?.items?.data?.[0]?.current_period_end ||
        0
    );
    const currentPeriodEnd = Number(fallbackCurrentPeriodEnd || 0);
    const nowUnix = Math.floor(Date.now() / 1000);
    if (!currentPeriodEnd || currentPeriodEnd <= nowUnix) {
      return NextResponse.json(
        {
          error: "Unable to schedule downgrade for this subscription",
          code: "INVALID_SUBSCRIPTION_PERIOD",
          detail: "Could not resolve valid period boundary for downgrade schedule.",
        },
        { status: 409 }
      );
    }

    const scheduledEffectiveAt = toIsoOrNull(currentPeriodEnd);
    await upsertBillingScheduledPlan({
      organizationId,
      scheduledPlan: selectedPlan,
      scheduledPlanEffectiveAt: scheduledEffectiveAt,
    });

    console.info("[STRIPE CHANGE PLAN] Downgrade scheduled for period end", {
      organizationId,
      customerId,
      subscriptionId: subscription.id,
      fromPlan: effectiveCurrentPlan,
      toPlan: selectedPlan,
      fromPriceId: currentPriceId,
      toPriceId: priceId,
      releasedScheduleId: existingScheduleId || null,
      scheduledEffectiveAt,
    });

    return NextResponse.json({
      ok: true,
      plan: effectiveCurrentPlan,
      in_place_update: false,
      downgrade_scheduled: true,
      scheduled_plan: selectedPlan,
      scheduled_plan_effective_at: scheduledEffectiveAt,
      subscription_id: subscription.id,
      message: "Downgrade scheduled for next billing cycle.",
    });
  } catch (error: unknown) {
    console.error("[STRIPE CHANGE PLAN ERROR]", {
      message: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: "Plan change failed" }, { status: 500 });
  }
}
