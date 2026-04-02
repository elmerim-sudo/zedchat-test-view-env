import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { logBillingTrace } from "@/lib/billing-trace";
import {
  ensureBillingColumns,
  getBillingScheduledPlan,
  resolveOrganizationForStripeSync,
  ensureStripeCheckoutLinksTable,
  syncWorkspaceSubscriptionFromStripe,
  upsertBillingScheduledPlan,
  upsertStripeCheckoutLink,
} from "@/lib/stripe-workspace-sync";
import { normalizePlanKey } from "@/lib/billing-plans";
import {
  derivePlanFromStripePriceId,
  getStripePriceIdForPlan,
} from "@/lib/stripe-prices";
import { sql } from "drizzle-orm";
import { assertCriticalServerEnv } from "@/lib/security/critical-env";

export const dynamic = "force-dynamic";

console.log("[WEBHOOK ROUTE FILE LOADED]");

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
assertCriticalServerEnv();

async function resolveCustomerVatInfo(customerId: string): Promise<{
  isReverseCharge: boolean;
  vatId: string | null;
}> {
  const taxIds = await stripe.customers.listTaxIds(customerId, { limit: 100 });
  const validVatId = taxIds.data.find(
    (taxId) =>
      taxId.type === "eu_vat" &&
      (taxId.verification?.status === "verified" || taxId.verification?.status === "pending")
  );

  return {
    isReverseCharge: Boolean(validVatId),
    vatId: validVatId?.value || null,
  };
}

async function applyDueScheduledDowngradeIfNeeded(params: {
  subscription: any;
  sessionId?: string | null;
  customerId?: string | null;
}): Promise<any> {
  const subscription = params.subscription;
  if (!subscription) return null;
  const resolvedCustomerId =
    params.customerId ||
    (typeof subscription.customer === "string" ? subscription.customer : null) ||
    null;
  const workspace = await resolveOrganizationForStripeSync({
    sessionId: params.sessionId || null,
    metadataOrganizationId:
      (subscription.metadata as any)?.organization_id ||
      (subscription.metadata as any)?.organizationId ||
      null,
    metadataWorkspaceId:
      (subscription.metadata as any)?.workspace_id ||
      (subscription.metadata as any)?.workspaceId ||
      null,
    customerId: resolvedCustomerId,
    subscriptionId: subscription.id,
  });
  if (!workspace?.organization_id) return subscription;

  const scheduled = await getBillingScheduledPlan(workspace.organization_id);
  const scheduledPlan = normalizePlanKey(scheduled.scheduled_plan);
  const scheduledMs = scheduled.scheduled_plan_effective_at
    ? Date.parse(scheduled.scheduled_plan_effective_at)
    : Number.NaN;
  if (scheduledPlan === "free" || !Number.isFinite(scheduledMs) || scheduledMs > Date.now()) {
    return subscription;
  }

  const items = Array.isArray(subscription.items?.data) ? subscription.items.data : [];
  if (items.length !== 1) {
    console.warn("[STRIPE WEBHOOK] Scheduled downgrade skip: unsupported item count", {
      organizationId: workspace.organization_id,
      subscriptionId: subscription.id,
      itemCount: items.length,
      scheduledPlan,
    });
    return subscription;
  }
  const currentPriceId = String(items[0].price?.id || "").trim();
  const currentPlan = normalizePlanKey(derivePlanFromStripePriceId(currentPriceId));
  if (currentPlan === scheduledPlan) {
    await upsertBillingScheduledPlan({
      organizationId: workspace.organization_id,
      scheduledPlan: null,
      scheduledPlanEffectiveAt: null,
    });
    return subscription;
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

  const { priceId } = getStripePriceIdForPlan(scheduledPlan);
  if (!priceId) {
    console.warn("[STRIPE WEBHOOK] Scheduled downgrade skip: missing price id", {
      organizationId: workspace.organization_id,
      subscriptionId: subscription.id,
      scheduledPlan,
    });
    return subscription;
  }
  const updatedSubscription = await stripe.subscriptions.update(subscription.id, {
    items: [{ id: items[0].id, price: priceId }],
    proration_behavior: "none",
  });
  await upsertBillingScheduledPlan({
    organizationId: workspace.organization_id,
    scheduledPlan: null,
    scheduledPlanEffectiveAt: null,
  });
  console.info("[STRIPE WEBHOOK] Applied due scheduled downgrade", {
    organizationId: workspace.organization_id,
    subscriptionId: subscription.id,
    fromPriceId: currentPriceId,
    toPriceId: priceId,
    scheduledPlan,
    releasedScheduleId: existingScheduleId || null,
  });
  return updatedSubscription;
}

async function ensureStripeWebhookEventsTable() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "stripe_webhook_events" (
      "event_id" text PRIMARY KEY,
      "event_type" text NOT NULL,
      "processed_at" text,
      "created_at" text DEFAULT now()
    );
  `);
  await db.execute(sql`
    ALTER TABLE "stripe_webhook_events"
    ADD COLUMN IF NOT EXISTS "processed_at" text;
  `);
}

async function hasProcessedStripeWebhookEvent(eventId: string) {
  const result = await db.execute(sql`
    SELECT "event_id"
    FROM "stripe_webhook_events"
    WHERE "event_id" = ${eventId}
      AND "processed_at" IS NOT NULL
    LIMIT 1;
  `);
  const rows = (result as any)?.rows;
  return Array.isArray(rows) && rows.length > 0;
}

async function markStripeWebhookEventProcessed(eventId: string, eventType: string) {
  const nowIso = new Date().toISOString();
  await db.execute(sql`
    INSERT INTO "stripe_webhook_events" ("event_id", "event_type", "processed_at")
    VALUES (${eventId}, ${eventType}, ${nowIso})
    ON CONFLICT ("event_id")
    DO UPDATE SET
      "event_type" = EXCLUDED."event_type",
      "processed_at" = EXCLUDED."processed_at";
  `);
}

export async function POST(req: Request) {
  const webhookPath = new URL(req.url).pathname;
  console.log("[WEBHOOK HIT]", req.method, webhookPath);
  const body = await req.text();
  const signature = req.headers.get("stripe-signature");

  if (!signature) {
    return NextResponse.json({ error: "No signature" }, { status: 400 });
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!
    );
    console.log("[WEBHOOK EVENT]", event.type, event.id);
  } catch (err) {
    console.error("Webhook signature verification failed:", err);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    await ensureBillingColumns();
    await ensureStripeWebhookEventsTable();
    await ensureStripeCheckoutLinksTable();

    const alreadyProcessed = await hasProcessedStripeWebhookEvent(event.id);
    if (alreadyProcessed) {
      if (process.env.NODE_ENV !== "production") {
        console.info("[STRIPE WEBHOOK] Duplicate event ignored", {
          eventId: event.id,
          eventType: event.type,
        });
      }
      return NextResponse.json({ received: true, duplicate: true });
    }

    if (process.env.NODE_ENV !== "production") {
      console.info("[STRIPE WEBHOOK] Received event", {
        eventId: event.id,
        eventType: event.type,
      });
      logBillingTrace("webhook-receive", {
        event_id: event.id,
        event_type: event.type,
      });
    }

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const sessionMetadata = (session.metadata ?? {}) as Record<string, string>;
      const sessionOrganizationId =
        sessionMetadata.organization_id ||
        sessionMetadata.workspace_id ||
        sessionMetadata.organizationId ||
        sessionMetadata.workspaceId ||
        null;
      await upsertStripeCheckoutLink({
        sessionId: session.id,
        organizationId: sessionOrganizationId,
        workspaceId: sessionMetadata.workspace_id || sessionMetadata.workspaceId || null,
        plan: sessionMetadata.plan || sessionMetadata.selectedPlan || null,
        mode: session.mode || null,
        priceId: null,
        userId: sessionMetadata.userId || null,
        customerId: typeof session.customer === "string" ? session.customer : null,
        subscriptionId:
          typeof session.subscription === "string" ? session.subscription : null,
      });
      if (process.env.NODE_ENV !== "production") {
        console.info("[STRIPE WEBHOOK] checkout.session.completed", {
          eventId: event.id,
          sessionId: session.id,
          metadata: session.metadata || {},
          workspaceId:
            session.metadata?.workspaceId ||
            session.metadata?.organizationId ||
            null,
          plan: session.metadata?.plan || session.metadata?.selectedPlan || null,
          customer: typeof session.customer === "string" ? session.customer : null,
          subscription:
            typeof session.subscription === "string" ? session.subscription : null,
        });
        logBillingTrace("webhook-checkout-session", {
          event_id: event.id,
          event_type: event.type,
          session_id: session.id,
          subscription_id:
            typeof session.subscription === "string" ? session.subscription : null,
          customer_id: typeof session.customer === "string" ? session.customer : null,
          metadata_organization_id:
            session.metadata?.organizationId || session.metadata?.workspaceId || null,
          metadata_workspace_id:
            session.metadata?.workspaceId || session.metadata?.organizationId || null,
        });
      }
      const subscriptionId =
        typeof session.subscription === "string" ? session.subscription : null;
      let subscription = subscriptionId
        ? await stripe.subscriptions.retrieve(subscriptionId)
        : null;
      subscription = await applyDueScheduledDowngradeIfNeeded({
        subscription,
        sessionId: session.id,
        customerId: typeof session.customer === "string" ? session.customer : null,
      });

      const customerId = typeof session.customer === "string" ? session.customer : null;
      if (customerId && subscriptionId && subscription) {
        const vatInfo = await resolveCustomerVatInfo(customerId);
        if (vatInfo.isReverseCharge) {
          await stripe.subscriptions.update(subscriptionId, {
            default_tax_rates: [],
          });
        }
      }

      await syncWorkspaceSubscriptionFromStripe({
        eventType: event.type,
        eventId: event.id,
        session,
        subscription,
        sessionId: session.id,
        customerId,
        fallbackStatus: "active",
      });
    }

    if (
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      let subscription = event.data.object as Stripe.Subscription;
      subscription = (await applyDueScheduledDowngradeIfNeeded({
        subscription,
        sessionId: null,
        customerId: typeof subscription.customer === "string" ? subscription.customer : null,
      })) || subscription;
      if (process.env.NODE_ENV !== "production") {
        console.info("[STRIPE WEBHOOK] subscription event", {
          eventId: event.id,
          eventType: event.type,
          metadata: subscription.metadata || {},
          workspaceId:
            subscription.metadata?.workspaceId ||
            subscription.metadata?.organizationId ||
            null,
          plan:
            subscription.metadata?.plan || subscription.metadata?.selectedPlan || null,
          customer:
            typeof subscription.customer === "string" ? subscription.customer : null,
          subscriptionId: subscription.id,
          status: subscription.status,
          cancel_at_period_end: subscription.cancel_at_period_end,
        });
        logBillingTrace("webhook-subscription-event", {
          event_id: event.id,
          event_type: event.type,
          subscription_id: subscription.id,
          customer_id:
            typeof subscription.customer === "string" ? subscription.customer : null,
          metadata_organization_id:
            subscription.metadata?.organizationId || subscription.metadata?.workspaceId || null,
          metadata_workspace_id:
            subscription.metadata?.workspaceId || subscription.metadata?.organizationId || null,
          status: subscription.status,
        });
      }
      await syncWorkspaceSubscriptionFromStripe({
        eventType: event.type,
        eventId: event.id,
        subscription,
        sessionId: null,
        customerId: typeof subscription.customer === "string" ? subscription.customer : null,
        fallbackStatus:
          event.type === "customer.subscription.deleted" ? "canceled" : null,
      });
    }

    if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
      const invoice = event.data.object as Stripe.Invoice;
      const invoiceLike = invoice as any;
      const subscriptionId =
        typeof invoiceLike.subscription === "string"
          ? invoiceLike.subscription
          : typeof invoiceLike.parent?.subscription_details?.subscription === "string"
          ? invoiceLike.parent.subscription_details.subscription
          : null;
      let subscription = subscriptionId
        ? await stripe.subscriptions.retrieve(subscriptionId)
        : null;
      subscription = await applyDueScheduledDowngradeIfNeeded({
        subscription,
        sessionId: null,
        customerId: typeof invoice.customer === "string" ? invoice.customer : null,
      });

      await syncWorkspaceSubscriptionFromStripe({
        eventType: event.type,
        eventId: event.id,
        subscription,
        sessionId: null,
        customerId: typeof invoice.customer === "string" ? invoice.customer : null,
        fallbackStatus: event.type === "invoice.payment_failed" ? "past_due" : "active",
      });
    }

    await markStripeWebhookEventProcessed(event.id, event.type);
  } catch (err) {
    console.error("[STRIPE WEBHOOK] DB sync failed", {
      eventId: event?.id || null,
      eventType: event?.type || null,
      error: err,
    });
    return NextResponse.json({ error: "DB error" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
