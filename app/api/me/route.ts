import { db } from "@/db/client";
import { organizationBilling, user } from "@/db/schema";
import { isActiveWorkspacePro } from "@/lib/billing-access";
import { getPlanDisplayName, getMonthlyMessageLimitForPlan } from "@/lib/billing-plans";
import { logBillingTrace } from "@/lib/billing-trace";
import { derivePlanFromStripePriceId } from "@/lib/stripe-prices";
import { listActiveWorkspaceSubscriptions } from "@/lib/stripe-workspace-subscription";
import { getBillingScheduledPlan } from "@/lib/stripe-workspace-sync";
import {
  ensureOrganizationMessageUsageTable,
  getOrganizationMonthlyMessageUsage,
} from "@/lib/message-usage";
import { getOrganizationMessageUsageStatus } from "@/lib/message-usage-gate";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import Stripe from "stripe";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  try {
    const orgCtx = await resolveActiveOrganizationContext();

    if (!orgCtx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Keep endpoint backward-compatible if migrations are not yet applied.
    await db.execute(sql`
      ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "trial_end" text;
    `);
    await ensureOrganizationMessageUsageTable();
    await db.execute(sql`
      ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "cancel_at_period_end" boolean DEFAULT false;
    `);
    await db.execute(sql`
      ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "dashboard_locale" text;
    `);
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

    const [existingUser] = await db
      .select()
      .from(user)
      .where(eq(user.email, orgCtx.userEmail));
    const organizationId =
      orgCtx.activeOrganizationId || existingUser?.organization_id || null;

    const [billing] = organizationId
      ? await db
          .select()
          .from(organizationBilling)
          .where(eq(organizationBilling.organization_id, organizationId))
          .limit(1)
      : [null];
    let effectiveBilling = billing;
    const usage = organizationId
      ? await getOrganizationMonthlyMessageUsage({ organizationId })
      : null;
    const scheduledPlan = organizationId
      ? await getBillingScheduledPlan(organizationId)
      : { scheduled_plan: null, scheduled_plan_effective_at: null };
    const usageStatus = getOrganizationMessageUsageStatus({
      plan: billing?.plan ?? "free",
      usage,
    });
    let activeStripeSubscriptionsCount: number | null = null;
    if (billing?.stripe_customer_id) {
      try {
        const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
        if (billing?.stripe_subscription_id) {
          const subscription = await stripe.subscriptions
            .retrieve(String(billing.stripe_subscription_id))
            .catch(() => null);
          const activePriceId = String(subscription?.items?.data?.[0]?.price?.id || "").trim();
          const inferredPlanFromPrice = derivePlanFromStripePriceId(activePriceId);
          const inferredPlan = inferredPlanFromPrice || "free";
          const normalizedStatus = String(subscription?.status || "").toLowerCase() || null;
          const currentPeriodEndUnix = Number((subscription as any)?.current_period_end || 0);
          const currentPeriodEndIso =
            Number.isFinite(currentPeriodEndUnix) && currentPeriodEndUnix > 0
              ? new Date(currentPeriodEndUnix * 1000).toISOString()
              : null;

          if (
            subscription &&
            organizationId &&
            (String(billing?.plan || "free") !== inferredPlan ||
              String(billing?.subscription_status || "") !== String(normalizedStatus || ""))
          ) {
            const updated = (
              await db
                .update(organizationBilling)
                .set({
                  plan: inferredPlan,
                  subscription_status: normalizedStatus,
                  current_period_end: currentPeriodEndIso,
                })
                .where(eq(organizationBilling.organization_id, organizationId))
                .returning()
            )[0];
            if (updated) {
              effectiveBilling = updated;
            }
            console.info("[API /api/me] Billing row synced from Stripe active price", {
              organizationId,
              stripeSubscriptionId: billing?.stripe_subscription_id,
              activePriceId,
              inferredCurrentPlan: inferredPlan,
              previousBillingPlan: billing?.plan ?? null,
              updatedBillingPlan: updated?.plan ?? inferredPlan,
            });
          }
        }
        const activeSubscriptions = await listActiveWorkspaceSubscriptions(
          stripe,
          String(billing.stripe_customer_id)
        );
        activeStripeSubscriptionsCount = activeSubscriptions.length;
      } catch (stripeAuditError) {
        console.warn("[API /api/me] Could not load active Stripe subscriptions count", {
          organizationId,
          stripeCustomerId: billing.stripe_customer_id,
          error:
            stripeAuditError instanceof Error
              ? stripeAuditError.message
              : String(stripeAuditError),
        });
      }
    }

    const responsePayload = {
      organization_id: organizationId,
      billing_row_organization_id: effectiveBilling?.organization_id ?? null,
      plan: effectiveBilling?.plan ?? "free",
      subscription_status: effectiveBilling?.subscription_status ?? null,
      stripe_customer_id: effectiveBilling?.stripe_customer_id ?? null,
      stripe_subscription_id: effectiveBilling?.stripe_subscription_id ?? null,
      scheduled_plan: scheduledPlan.scheduled_plan ?? null,
      scheduled_plan_effective_at: scheduledPlan.scheduled_plan_effective_at ?? null,
      current_period_end: effectiveBilling?.current_period_end ?? null,
      trial_end: effectiveBilling?.trial_end ?? null,
      cancel_at_period_end: effectiveBilling?.cancel_at_period_end ?? false,
      can_use_pro_features: isActiveWorkspacePro({
        organization_id: organizationId,
        plan: effectiveBilling?.plan ?? "free",
        subscription_status: effectiveBilling?.subscription_status ?? null,
        cancel_at_period_end: effectiveBilling?.cancel_at_period_end ?? false,
        current_period_end: effectiveBilling?.current_period_end ?? null,
        trial_end: effectiveBilling?.trial_end ?? null,
      }),
      plan_display_name: getPlanDisplayName(effectiveBilling?.plan ?? "free"),
      monthly_message_limit: getMonthlyMessageLimitForPlan(effectiveBilling?.plan ?? "free"),
      monthly_messages_used: usageStatus.used,
      monthly_messages_remaining: usageStatus.remaining,
      monthly_messages_usage_percent: usageStatus.usagePercent,
      monthly_messages_over_limit: usageStatus.overLimit,
      active_stripe_subscriptions_count: activeStripeSubscriptionsCount,
      has_duplicate_active_subscriptions:
        typeof activeStripeSubscriptionsCount === "number" &&
        activeStripeSubscriptionsCount > 1,
      dashboard_locale: existingUser?.dashboard_locale ?? null,
    };

    logBillingTrace("api/me", {
      activeOrganizationIdUI: orgCtx.activeOrganizationId || null,
      checkoutOrganizationId: null,
      webhookUpdatedOrganizationId: null,
      apiMeOrganizationId: responsePayload.organization_id ?? null,
      apiWorkspacesActiveOrganizationId: null,
      can_use_pro_features: responsePayload.can_use_pro_features ?? null,
      organizationIdUsedForBillingQuery: organizationId,
      billingRowOrganizationId: effectiveBilling?.organization_id ?? null,
      plan: responsePayload.plan,
      subscription_status: responsePayload.subscription_status,
      stripe_customer_id: responsePayload.stripe_customer_id,
      stripe_subscription_id: responsePayload.stripe_subscription_id,
    });

    return NextResponse.json(
      responsePayload,
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error: any) {
    console.error("[API /api/me] failed", {
      message: error?.message || "Unknown error",
      code: error?.code || null,
    });
    return NextResponse.json(
      {
        error: "Failed to fetch current user billing state",
        message: error?.message || "Unknown error",
      },
      {
        status: 500,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }
}
