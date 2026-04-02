import Stripe from "stripe";
import { db } from "@/db/client";
import { metadata, organizationBilling } from "@/db/schema";
import { and, eq, isNull, or } from "drizzle-orm";
import { ensureBillingColumns } from "@/lib/stripe-workspace-sync";

function getStripe(): Stripe {
  return new Stripe(process.env.STRIPE_SECRET_KEY!);
}

export async function getWorkspaceStripeCustomerId(
  organizationId: string
): Promise<string | null> {
  await ensureBillingColumns();
  const id = String(organizationId || "").trim();
  if (!id) return null;
  const [row] = await db
    .select({ stripe_customer_id: organizationBilling.stripe_customer_id })
    .from(organizationBilling)
    .where(eq(organizationBilling.organization_id, id))
    .limit(1);
  const cid = row?.stripe_customer_id ? String(row.stripe_customer_id).trim() : "";
  return cid || null;
}

export async function updateWorkspaceStripeCustomerId(params: {
  organizationId: string;
  stripeCustomerId: string;
}): Promise<void> {
  await ensureBillingColumns();
  const orgId = String(params.organizationId || "").trim();
  const stripeCustomerId = String(params.stripeCustomerId || "").trim();
  if (!orgId || !stripeCustomerId) return;

  await db
    .insert(organizationBilling)
    .values({
      organization_id: orgId,
      plan: "free",
      subscription_status: "inactive",
      stripe_customer_id: stripeCustomerId,
    })
    .onConflictDoUpdate({
      target: organizationBilling.organization_id,
      set: { stripe_customer_id: stripeCustomerId },
    });
}

async function ensureOrganizationBillingRow(organizationId: string) {
  const [row] = await db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.organization_id, organizationId))
    .limit(1);
  if (row) return;
  await db.insert(organizationBilling).values({
    organization_id: organizationId,
    plan: "free",
    subscription_status: "inactive",
  });
}

/**
 * Returns a Stripe Customer id for this workspace. Creates one in Stripe and
 * persists it only when the billing row has no customer yet (idempotent).
 */
export async function ensureWorkspaceStripeCustomer(params: {
  organizationId: string;
  userEmail: string | null | undefined;
  /** When omitted, loads `metadata.business_name` for this organization if present */
  workspaceName?: string | null;
}): Promise<{ stripeCustomerId: string; created: boolean }> {
  const organizationId = String(params.organizationId || "").trim();
  if (!organizationId) {
    throw new Error("Missing organizationId");
  }
  await ensureBillingColumns();
  await ensureOrganizationBillingRow(organizationId);

  const [existingRow] = await db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.organization_id, organizationId))
    .limit(1);
  const existingId = existingRow?.stripe_customer_id
    ? String(existingRow.stripe_customer_id).trim()
    : "";
  if (existingId) {
    return { stripeCustomerId: existingId, created: false };
  }

  let workspaceName: string | null =
    params.workspaceName === undefined || params.workspaceName === null
      ? null
      : String(params.workspaceName).trim() || null;
  if (params.workspaceName === undefined) {
    const [metaRow] = await db
      .select({ business_name: metadata.business_name })
      .from(metadata)
      .where(eq(metadata.organization_id, organizationId))
      .limit(1);
    workspaceName = metaRow?.business_name ? String(metaRow.business_name).trim() : null;
  }

  const stripe = getStripe();
  const emailRaw = String(params.userEmail || "").trim();
  const customer = await stripe.customers.create({
    ...(emailRaw ? { email: emailRaw } : {}),
    ...(workspaceName ? { name: workspaceName } : {}),
    metadata: {
      app: "zedchat",
      organization_id: organizationId,
      workspace_id: organizationId,
      workspace_name: workspaceName || "",
    },
  });

  const [afterUpdate] = await db
    .update(organizationBilling)
    .set({ stripe_customer_id: customer.id })
    .where(
      and(
        eq(organizationBilling.organization_id, organizationId),
        or(isNull(organizationBilling.stripe_customer_id), eq(organizationBilling.stripe_customer_id, ""))
      )
    )
    .returning();

  if (afterUpdate?.stripe_customer_id) {
    console.info("[STRIPE WORKSPACE CUSTOMER] Created Stripe customer for workspace", {
      organizationId,
      stripeCustomerId: customer.id,
    });
    return { stripeCustomerId: customer.id, created: true };
  }

  const [again] = await db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.organization_id, organizationId))
    .limit(1);
  const recovered = again?.stripe_customer_id ? String(again.stripe_customer_id).trim() : "";
  if (recovered) {
    console.warn("[STRIPE WORKSPACE CUSTOMER] Concurrent customer create; using existing row", {
      organizationId,
      stripeCustomerId: recovered,
      unusedStripeCustomerId: customer.id,
    });
    return { stripeCustomerId: recovered, created: false };
  }

  throw new Error("Failed to persist workspace Stripe customer id");
}

/**
 * Legacy repair: subscription metadata must match this workspace before we copy customer id to the row.
 */
export async function tryBackfillWorkspaceStripeCustomerFromSubscription(params: {
  organizationId: string;
  stripeSubscriptionId: string;
}): Promise<string | null> {
  const organizationId = String(params.organizationId || "").trim();
  const stripeSubscriptionId = String(params.stripeSubscriptionId || "").trim();
  if (!organizationId || !stripeSubscriptionId) return null;

  const stripe = getStripe();
  const sub = await stripe.subscriptions.retrieve(stripeSubscriptionId);
  const meta = (sub.metadata || {}) as Record<string, string>;
  const fromMeta = String(
    meta.organization_id ||
      meta.organizationId ||
      meta.workspace_id ||
      meta.workspaceId ||
      ""
  ).trim();
  if (!fromMeta || fromMeta !== organizationId) {
    console.warn(
      "[STRIPE PORTAL] Cannot backfill customer: subscription metadata does not match workspace",
      {
        organizationId,
        stripeSubscriptionId,
        metadataOrganizationOrWorkspace: fromMeta || null,
      }
    );
    return null;
  }

  const cust = sub.customer;
  const customerId = typeof cust === "string" ? cust : cust?.id;
  if (!customerId) return null;

  await db
    .update(organizationBilling)
    .set({ stripe_customer_id: customerId })
    .where(eq(organizationBilling.organization_id, organizationId));

  console.info("[STRIPE PORTAL] Backfilled stripe_customer_id from subscription (metadata match)", {
    organizationId,
    stripeSubscriptionId,
    stripeCustomerId: customerId,
  });
  return customerId;
}
