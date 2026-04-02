import Stripe from "stripe";
import { db } from "@/db/client";
import { organizationBilling } from "@/db/schema";
import { normalizePlanKey } from "@/lib/billing-plans";
import { logBillingTrace } from "@/lib/billing-trace";
import { derivePlanFromStripePriceId } from "@/lib/stripe-prices";
import { eq, sql } from "drizzle-orm";

type PlanType = "free" | "starter" | "growth" | "pro";

function toIsoOrNull(unixSeconds?: number | null): string | null {
  if (!unixSeconds || Number.isNaN(unixSeconds)) return null;
  return new Date(unixSeconds * 1000).toISOString();
}

function normalizeSubscriptionStatus(
  status?: Stripe.Subscription.Status | null
): string {
  return String(status || "").toLowerCase();
}

function derivePlanFromSubscription(params: {
  status?: Stripe.Subscription.Status | null;
  desiredPlan?: string | null;
}): PlanType {
  const desiredPlanNormalized = normalizePlanKey(params.desiredPlan);
  const normalized = normalizeSubscriptionStatus(params.status);

  if (normalized === "active") {
    return desiredPlanNormalized === "free" ? "pro" : desiredPlanNormalized;
  }

  if (normalized === "past_due") {
    return desiredPlanNormalized === "free" ? "pro" : desiredPlanNormalized;
  }

  if (
    normalized === "canceled" ||
    normalized === "unpaid" ||
    normalized === "incomplete_expired"
  ) {
    return "free";
  }

  return "free";
}

function getActiveSubscriptionPriceInfo(subscription?: Stripe.Subscription | null): {
  activePriceId: string | null;
  activeItemCount: number;
  inferredPlanFromPrice: PlanType | null;
} {
  const items = Array.isArray(subscription?.items?.data) ? subscription.items.data : [];
  const activeItemCount = items.length;
  const activePriceId = String(items[0]?.price?.id || "").trim() || null;
  const inferred = derivePlanFromStripePriceId(activePriceId);
  const inferredPlanFromPrice =
    inferred && normalizePlanKey(inferred) !== "free"
      ? (normalizePlanKey(inferred) as PlanType)
      : null;
  return { activePriceId, activeItemCount, inferredPlanFromPrice };
}

export async function ensureBillingColumns() {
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
  await db.execute(sql`
    ALTER TABLE "organization_billing"
    ADD COLUMN IF NOT EXISTS "vat_status" text;
  `);
  await db.execute(sql`
    ALTER TABLE "organization_billing"
    ADD COLUMN IF NOT EXISTS "vat_id" text;
  `);
  await db.execute(sql`
    ALTER TABLE "organization_billing"
    ADD COLUMN IF NOT EXISTS "vat_tax_rate_id" text;
  `);
}

export async function ensureBillingScheduleTable() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "organization_billing_schedule" (
      "organization_id" text PRIMARY KEY,
      "scheduled_plan" text,
      "scheduled_plan_effective_at" text,
      "updated_at" text DEFAULT now()
    );
  `);
}

export async function upsertBillingScheduledPlan(input: {
  organizationId: string;
  scheduledPlan: string | null;
  scheduledPlanEffectiveAt: string | null;
}) {
  await ensureBillingScheduleTable();
  await db.execute(sql`
    INSERT INTO "organization_billing_schedule" (
      "organization_id",
      "scheduled_plan",
      "scheduled_plan_effective_at",
      "updated_at"
    )
    VALUES (
      ${input.organizationId},
      ${input.scheduledPlan},
      ${input.scheduledPlanEffectiveAt},
      ${new Date().toISOString()}
    )
    ON CONFLICT ("organization_id")
    DO UPDATE SET
      "scheduled_plan" = EXCLUDED."scheduled_plan",
      "scheduled_plan_effective_at" = EXCLUDED."scheduled_plan_effective_at",
      "updated_at" = EXCLUDED."updated_at";
  `);
}

export async function getBillingScheduledPlan(organizationId: string) {
  await ensureBillingScheduleTable();
  const result = await db.execute(sql`
    SELECT "scheduled_plan", "scheduled_plan_effective_at"
    FROM "organization_billing_schedule"
    WHERE "organization_id" = ${organizationId}
    LIMIT 1;
  `);
  const row = (result as any)?.rows?.[0];
  return {
    scheduled_plan: row?.scheduled_plan ?? null,
    scheduled_plan_effective_at: row?.scheduled_plan_effective_at ?? null,
  };
}

export async function ensureStripeCheckoutLinksTable() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "stripe_checkout_links" (
      "session_id" text PRIMARY KEY,
      "organization_id" text NOT NULL,
      "workspace_id" text,
      "user_id" text,
      "plan" text,
      "mode" text,
      "price_id" text,
      "stripe_customer_id" text,
      "stripe_subscription_id" text,
      "created_at" text DEFAULT now(),
      "updated_at" text DEFAULT now()
    );
  `);
}

export async function upsertStripeCheckoutLink(input: {
  sessionId: string;
  organizationId: string | null;
  workspaceId: string | null;
  plan: string | null;
  mode: string | null;
  priceId: string | null;
  userId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
}) {
  if (!input.sessionId || !input.organizationId) return;
  await db.execute(sql`
    INSERT INTO "stripe_checkout_links" (
      "session_id",
      "organization_id",
      "workspace_id",
      "user_id",
      "plan",
      "mode",
      "price_id",
      "stripe_customer_id",
      "stripe_subscription_id",
      "updated_at"
    )
    VALUES (
      ${input.sessionId},
      ${input.organizationId},
      ${input.workspaceId},
      ${input.userId},
      ${input.plan},
      ${input.mode},
      ${input.priceId},
      ${input.customerId},
      ${input.subscriptionId},
      ${new Date().toISOString()}
    )
    ON CONFLICT ("session_id")
    DO UPDATE SET
      "organization_id" = COALESCE(EXCLUDED."organization_id", "stripe_checkout_links"."organization_id"),
      "workspace_id" = COALESCE(EXCLUDED."workspace_id", "stripe_checkout_links"."workspace_id"),
      "user_id" = COALESCE(EXCLUDED."user_id", "stripe_checkout_links"."user_id"),
      "plan" = COALESCE(EXCLUDED."plan", "stripe_checkout_links"."plan"),
      "mode" = COALESCE(EXCLUDED."mode", "stripe_checkout_links"."mode"),
      "price_id" = COALESCE(EXCLUDED."price_id", "stripe_checkout_links"."price_id"),
      "stripe_customer_id" = COALESCE(EXCLUDED."stripe_customer_id", "stripe_checkout_links"."stripe_customer_id"),
      "stripe_subscription_id" = COALESCE(EXCLUDED."stripe_subscription_id", "stripe_checkout_links"."stripe_subscription_id"),
      "updated_at" = EXCLUDED."updated_at";
  `);
}

export async function resolveOrganizationForStripeSync(params: {
  sessionId?: string | null;
  metadataOrganizationId?: string | null;
  metadataWorkspaceId?: string | null;
  customerId?: string | null;
  subscriptionId?: string | null;
}) {
  const { sessionId, metadataOrganizationId, metadataWorkspaceId, customerId, subscriptionId } =
    params;

  const metaOrg = String(metadataOrganizationId || "").trim();
  const metaWs = String(metadataWorkspaceId || "").trim();

  if (metaOrg) {
    const [match] = await db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.organization_id, metaOrg))
      .limit(1);
    if (match) {
      return { organization_id: metaOrg, record: match, resolvedBy: "metadata" } as const;
    }
    return { organization_id: metaOrg, record: null, resolvedBy: "metadata" } as const;
  }
  if (metaWs) {
    const [match] = await db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.organization_id, metaWs))
      .limit(1);
    if (match) {
      return { organization_id: metaWs, record: match, resolvedBy: "metadata" } as const;
    }
    return { organization_id: metaWs, record: null, resolvedBy: "metadata" } as const;
  }

  const trimmedCustomerId = String(customerId || "").trim();
  const trimmedSubscriptionId = String(subscriptionId || "").trim();
  const trimmedSessionId = String(sessionId || "").trim();

  if (trimmedCustomerId) {
    const [match] = await db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.stripe_customer_id, trimmedCustomerId))
      .limit(1);
    if (match) {
      return {
        organization_id: match.organization_id,
        record: match,
        resolvedBy: "customer",
      } as const;
    }
  }

  if (trimmedSubscriptionId) {
    const [match] = await db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.stripe_subscription_id, trimmedSubscriptionId))
      .limit(1);
    if (match) {
      return {
        organization_id: match.organization_id,
        record: match,
        resolvedBy: "subscription",
      } as const;
    }
  }

  if (trimmedSessionId) {
    const result = await db.execute(sql`
      SELECT "organization_id"
      FROM "stripe_checkout_links"
      WHERE "session_id" = ${trimmedSessionId}
      LIMIT 1;
    `);
    const row = (result as any)?.rows?.[0];
    if (row?.organization_id) {
      const [match] = await db
        .select()
        .from(organizationBilling)
        .where(eq(organizationBilling.organization_id, row.organization_id))
        .limit(1);
      return {
        organization_id: row.organization_id as string,
        record: match || null,
        resolvedBy: "checkout_link",
      } as const;
    }
  }

  if (trimmedCustomerId) {
    const linkResult = await db.execute(sql`
      SELECT "organization_id"
      FROM "stripe_checkout_links"
      WHERE "stripe_customer_id" = ${trimmedCustomerId}
      ORDER BY "updated_at" DESC NULLS LAST
      LIMIT 1;
    `);
    const linkRow = (linkResult as any)?.rows?.[0];
    if (linkRow?.organization_id) {
      const [linkedBilling] = await db
        .select()
        .from(organizationBilling)
        .where(eq(organizationBilling.organization_id, linkRow.organization_id))
        .limit(1);
      return {
        organization_id: linkRow.organization_id as string,
        record: linkedBilling || null,
        resolvedBy: "checkout_link",
      } as const;
    }
  }

  return null;
}

export async function syncWorkspaceSubscriptionFromStripe(params: {
  eventType: string;
  eventId?: string;
  subscription?: Stripe.Subscription | null;
  session?: Stripe.Checkout.Session | null;
  sessionId?: string | null;
  customerId?: string | null;
  fallbackStatus?: string | null;
  vatStatus?: string | null;
  vatId?: string | null;
  vatTaxRateId?: string | null;
  scheduledPlan?: string | null;
  scheduledPlanEffectiveAt?: string | null;
}) {
  const { eventType, eventId, subscription, session, sessionId, customerId, fallbackStatus } =
    params;

  const sessionMetadata = (session?.metadata ?? {}) as Record<string, string>;
  const subscriptionMetadata = (subscription?.metadata ?? {}) as Record<string, string>;
  const metadataOrganizationId =
    subscriptionMetadata.organization_id ||
    subscriptionMetadata.organizationId ||
    sessionMetadata.organization_id ||
    sessionMetadata.organizationId ||
    null;
  const metadataWorkspaceId =
    subscriptionMetadata.workspace_id ||
    subscriptionMetadata.workspaceId ||
    sessionMetadata.workspace_id ||
    sessionMetadata.workspaceId ||
    null;

  const resolvedCustomerId =
    customerId ||
    (typeof subscription?.customer === "string" ? subscription.customer : null) ||
    (typeof session?.customer === "string" ? session.customer : null) ||
    null;
  const resolvedSubscriptionId =
    subscription?.id ||
    (typeof session?.subscription === "string" ? session.subscription : null) ||
    null;

  const targetWorkspace = await resolveOrganizationForStripeSync({
    sessionId: sessionId || session?.id || null,
    metadataOrganizationId,
    metadataWorkspaceId,
    customerId: resolvedCustomerId,
    subscriptionId: resolvedSubscriptionId,
  });

  if (!metadataOrganizationId && !metadataWorkspaceId) {
    console.error("[STRIPE SYNC] Missing organization metadata", {
      eventType,
      sessionMetadata,
      subscriptionMetadata,
      customerId: resolvedCustomerId,
      subscriptionId: resolvedSubscriptionId,
    });
  }

  if (!targetWorkspace) {
    if (resolvedCustomerId) {
      console.warn(
        "[STRIPE SYNC] Could not map Stripe customer to a workspace (check organization_billing.stripe_customer_id and metadata)",
        {
          eventType,
          customerId: resolvedCustomerId,
          subscriptionId: resolvedSubscriptionId,
        }
      );
    }
    console.error("[STRIPE SYNC] Could not resolve organizationId", {
      eventType,
      metadataOrganizationId,
      metadataWorkspaceId,
      sessionMetadata,
      subscriptionMetadata,
      customerId: resolvedCustomerId,
      subscriptionId: resolvedSubscriptionId,
    });
    return;
  }
  if (process.env.NODE_ENV !== "production") {
    console.info("[STRIPE WEBHOOK] organization resolved", {
      eventType,
      eventId,
      sessionId: sessionId || session?.id || null,
      subscriptionId: resolvedSubscriptionId,
      customerId: resolvedCustomerId,
      metadataOrganizationId,
      metadataWorkspaceId,
      resolvedOrganizationId: targetWorkspace.organization_id,
      resolvedBy: targetWorkspace.resolvedBy,
    });
  }

  const normalizedStatus =
    normalizeSubscriptionStatus(subscription?.status) ||
    String(fallbackStatus || "").toLowerCase();
  const previousSubscriptionId = targetWorkspace.record?.stripe_subscription_id || null;
  const isCancellationFromStaleSubscription =
    Boolean(
      resolvedSubscriptionId &&
        previousSubscriptionId &&
        resolvedSubscriptionId !== previousSubscriptionId &&
        (normalizedStatus === "canceled" ||
          normalizedStatus === "unpaid" ||
          normalizedStatus === "incomplete_expired")
    );
  if (isCancellationFromStaleSubscription) {
    console.info("[STRIPE SYNC] Ignoring stale subscription cancellation event", {
      eventType,
      organizationId: targetWorkspace.organization_id,
      staleSubscriptionId: resolvedSubscriptionId,
      activeSubscriptionId: previousSubscriptionId,
    });
    return;
  }
  const desiredPlanFromMetadata =
    subscriptionMetadata.selectedPlan ||
    subscriptionMetadata.plan ||
    sessionMetadata.selectedPlan ||
    sessionMetadata.plan ||
    null;
  const { activePriceId, activeItemCount, inferredPlanFromPrice } =
    getActiveSubscriptionPriceInfo(subscription);
  if (activeItemCount > 1) {
    console.warn("[STRIPE SYNC] Subscription has multiple items, using first item for plan", {
      eventType,
      subscriptionId: resolvedSubscriptionId,
      organizationId: targetWorkspace.organization_id,
      activeItemCount,
    });
  }
  if (activePriceId && !inferredPlanFromPrice) {
    console.warn("[STRIPE SYNC] Unknown Stripe price id for plan mapping", {
      eventType,
      priceIdFromSubscription: activePriceId,
      subscriptionId: resolvedSubscriptionId,
      organizationId: targetWorkspace.organization_id,
    });
  }
  // Stripe subscription active item price is authoritative for current plan.
  const desiredPlan = inferredPlanFromPrice || desiredPlanFromMetadata || null;
  const previousPlan = normalizePlanKey(targetWorkspace.record?.plan) as PlanType;
  let nextPlan = derivePlanFromSubscription({
    status: (normalizedStatus || null) as Stripe.Subscription.Status | null,
    desiredPlan,
  });
  const hasPendingUpdate = Boolean((subscription as any)?.pending_update);
  if (hasPendingUpdate && !inferredPlanFromPrice) {
    // Pending update exists => payment confirmation not final yet; keep current access plan.
    nextPlan = previousPlan;
    console.info("[STRIPE SYNC] Payment pending, keeping existing plan", {
      eventType,
      organizationId: targetWorkspace.organization_id,
      subscriptionId: resolvedSubscriptionId,
      previousPlan,
    });
  }
  if (inferredPlanFromPrice && nextPlan !== inferredPlanFromPrice) {
    nextPlan = inferredPlanFromPrice;
  }
  if (eventType === "invoice.payment_failed") {
    nextPlan = previousPlan;
    console.warn("[STRIPE SYNC] Payment failed, keeping existing plan", {
      eventType,
      organizationId: targetWorkspace.organization_id,
      subscriptionId: resolvedSubscriptionId,
      previousPlan,
    });
  }
  if (eventType === "invoice.paid" && nextPlan !== previousPlan) {
    console.info("[STRIPE SYNC] Payment confirmed, applying plan", {
      eventType,
      organizationId: targetWorkspace.organization_id,
      subscriptionId: resolvedSubscriptionId,
      previousPlan,
      nextPlan,
    });
  }
  const currentPeriodEndUnix = Number(
    (subscription as any)?.current_period_end ??
      (subscription as any)?.items?.data?.[0]?.current_period_end ??
      null
  );
  const currentPeriodEnd = toIsoOrNull(
    Number.isFinite(currentPeriodEndUnix) ? currentPeriodEndUnix : null
  );
  const cancelAtPeriodEnd = Boolean(subscription?.cancel_at_period_end);

  const nowIso = new Date().toISOString();
  const effectiveSubscriptionId = resolvedSubscriptionId || previousSubscriptionId || null;
  const upsertPayload = {
    organization_id: targetWorkspace.organization_id,
    stripe_customer_id:
      resolvedCustomerId || targetWorkspace.record?.stripe_customer_id || null,
    stripe_subscription_id: effectiveSubscriptionId,
    subscription_status: normalizedStatus || fallbackStatus || null,
    vat_status: params.vatStatus ?? targetWorkspace.record?.vat_status ?? null,
    vat_id: params.vatId ?? targetWorkspace.record?.vat_id ?? null,
    vat_tax_rate_id: params.vatTaxRateId ?? targetWorkspace.record?.vat_tax_rate_id ?? null,
    current_period_end: currentPeriodEnd,
    cancel_at_period_end: cancelAtPeriodEnd,
    plan: nextPlan,
    activated_at:
      nextPlan !== "free" ? nowIso : targetWorkspace.record?.activated_at || null,
    deactivated_at: nextPlan === "free" ? nowIso : null,
  };
  try {
    console.info("[STRIPE SYNC] Plan inference", {
      eventType,
      organizationId: targetWorkspace.organization_id,
      subscriptionId: resolvedSubscriptionId,
      activePriceId,
      inferredCurrentPlan: inferredPlanFromPrice,
      desiredPlanFromMetadata,
      previousBillingPlan: previousPlan,
      nextBillingPlan: nextPlan,
    });
    await db
      .insert(organizationBilling)
      .values(upsertPayload)
      .onConflictDoUpdate({
        target: organizationBilling.organization_id,
        set: {
          ...upsertPayload,
        },
      });
    if (
      typeof params.scheduledPlan !== "undefined" ||
      typeof params.scheduledPlanEffectiveAt !== "undefined"
    ) {
      await upsertBillingScheduledPlan({
        organizationId: targetWorkspace.organization_id,
        scheduledPlan: params.scheduledPlan ?? null,
        scheduledPlanEffectiveAt: params.scheduledPlanEffectiveAt ?? null,
      });
    }
  } catch (error) {
    console.error("[STRIPE SYNC] organization_billing upsert failed", {
      eventType,
      organizationId: targetWorkspace.organization_id,
      customerId: resolvedCustomerId,
      subscriptionId: resolvedSubscriptionId,
      status: normalizedStatus || fallbackStatus || null,
      error,
    });
    throw error;
  }

  const [updatedRecord] = await db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.organization_id, targetWorkspace.organization_id))
    .limit(1);

  if (!updatedRecord) {
    console.error("[STRIPE SYNC] organization_billing row missing after upsert", {
      eventType,
      organizationId: targetWorkspace.organization_id,
    });
  }

  const unchangedAfterSync =
    (targetWorkspace.record?.plan || null) === (updatedRecord?.plan || null) &&
    (targetWorkspace.record?.subscription_status || null) ===
      (updatedRecord?.subscription_status || null) &&
    (targetWorkspace.record?.stripe_customer_id || null) ===
      (updatedRecord?.stripe_customer_id || null) &&
    (targetWorkspace.record?.stripe_subscription_id || null) ===
      (updatedRecord?.stripe_subscription_id || null);
  if (unchangedAfterSync) {
    console.error("[STRIPE SYNC] Webhook processed but billing row did not change", {
      eventType,
      organizationId: targetWorkspace.organization_id,
      oldRow: targetWorkspace.record || null,
      newRow: updatedRecord || null,
    });
  }

  if (process.env.NODE_ENV !== "production") {
    logBillingTrace("webhook-sync", {
      activeOrganizationIdUI: null,
      checkoutOrganizationId: metadataOrganizationId || metadataWorkspaceId || null,
      webhookUpdatedOrganizationId: targetWorkspace.organization_id,
      apiMeOrganizationId: null,
      apiWorkspacesActiveOrganizationId: null,
      can_use_pro_features: nextPlan !== "free",
      eventId: eventId || null,
      eventType,
      checkoutSessionId: sessionId || session?.id || null,
      resolvedBy: targetWorkspace.resolvedBy,
      metadata_organization_id: metadataOrganizationId,
      metadata_workspace_id: metadataWorkspaceId,
      metadata_plan:
        subscriptionMetadata.plan ||
        sessionMetadata.plan ||
        subscriptionMetadata.selectedPlan ||
        sessionMetadata.selectedPlan ||
        null,
      workspaceId: targetWorkspace.organization_id,
      oldPlan: targetWorkspace.record?.plan || "free",
      oldSubscriptionStatus: targetWorkspace.record?.subscription_status || null,
      newPlan: nextPlan,
      newSubscriptionStatus: normalizedStatus || fallbackStatus || null,
      stripeCustomerId: resolvedCustomerId,
      stripeSubscriptionId: resolvedSubscriptionId,
      cancelAtPeriodEnd,
      currentPeriodEnd,
      upsertPayload,
      upsertSucceeded: Boolean(updatedRecord),
      resultingRow: updatedRecord || null,
      session_id: sessionId || session?.id || null,
      subscription_id: resolvedSubscriptionId,
      customer_id: resolvedCustomerId,
      metadata: {
        organizationId: metadataOrganizationId,
        workspaceId: metadataWorkspaceId,
      },
      resolved_organization_id: targetWorkspace.organization_id,
      resolved_by: targetWorkspace.resolvedBy,
    });
  }
}
