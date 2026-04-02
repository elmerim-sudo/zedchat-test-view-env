import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { organizationBilling, user } from "@/db/schema";
import { logBillingTrace } from "@/lib/billing-trace";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { eq, sql } from "drizzle-orm";
import { userHasOrganizationAccess } from "@/lib/organization-context";
import { normalizePlanKey } from "@/lib/billing-plans";
import { getAllowedCheckoutPlans, getStripePriceIdForPlan } from "@/lib/stripe-prices";
import { assertCriticalServerEnv } from "@/lib/security/critical-env";
import { ensureWorkspaceStripeCustomer } from "@/lib/stripe-workspace-customer";
import {
  analyzeWorkspaceSubscriptionsForCustomer,
  getPlanFromWorkspaceSubscription,
  listActiveWorkspaceSubscriptions,
} from "@/lib/stripe-workspace-subscription";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ✅ Set apiVersion explicitly (recommended)
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
assertCriticalServerEnv();

const checkoutBodySchema = z.object({
  plan: z.string().trim().min(1).max(40).optional(),
  organizationId: z.string().trim().min(1).max(128).optional(),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  activeWorkspaceOrgIdUI: z.string().trim().min(1).max(128).optional(),
});
function resolveStripeMode(value: string | undefined | null): "test" | "live" | "unknown" {
  const key = String(value || "");
  if (key.startsWith("sk_test_") || key.startsWith("pk_test_")) return "test";
  if (key.startsWith("sk_live_") || key.startsWith("pk_live_")) return "live";
  return "unknown";
}
function isActiveProduct(
  product: Stripe.Product | Stripe.DeletedProduct | null
): product is Stripe.Product {
  return Boolean(product && !("deleted" in product && product.deleted === true));
}

export async function POST(req: Request) {
  let debugSelectedPlan: string | null = null;
  let debugWorkspaceId: string | null = null;
  try {
    const rawBody = await req.json().catch(() => ({}));
    const parsedBody = checkoutBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    const body = parsedBody.data;
    debugSelectedPlan = String(body?.plan || "").trim() || null;
    debugWorkspaceId =
      String(body?.organizationId || body?.workspaceId || body?.activeWorkspaceOrgIdUI || "").trim() ||
      null;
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
    const requestedOrganizationId = String(body?.organizationId || body?.workspaceId || "").trim();
    const canUseRequestedOrg = requestedOrganizationId
      ? await userHasOrganizationAccess(orgCtx.userEmail, requestedOrganizationId)
      : false;
    const organizationId =
      (canUseRequestedOrg ? requestedOrganizationId : null) ||
      orgCtx.activeOrganizationId ||
      existingUser.organization_id ||
      null;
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

    const [orgBilling] = await db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.organization_id, organizationId))
      .limit(1);
    if (!orgBilling) {
      await db.insert(organizationBilling).values({
        organization_id: organizationId,
        plan: "free",
        subscription_status: "inactive",
      });
    }

    const origin = new URL(req.url).origin;

    const selectedPlanRaw = String(body?.plan || "pro");
    const selectedPlanNormalized = normalizePlanKey(selectedPlanRaw);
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
    const selectedPlan = selectedPlanNormalized;
    const { priceId } = getStripePriceIdForPlan(selectedPlan);
    if (!priceId) {
      const requiredEnvByPlan = {
        starter: "STRIPE_PRICE_STARTER",
        growth: "STRIPE_PRICE_GROWTH",
        pro: "STRIPE_PRICE_PRO (or legacy STRIPE_PRICE_ID)",
      } as const;
      return NextResponse.json(
        {
          error: "Missing Stripe price id for selected plan",
          selected_plan: selectedPlan,
          required_env: requiredEnvByPlan[selectedPlan],
        },
        { status: 500 }
      );
    }

    // Load Stripe objects used by Checkout for tax/config visibility.
    const stripePrice = await stripe.prices.retrieve(priceId, {
      expand: ["product"],
    });
    const stripeProduct =
      typeof stripePrice.product === "string" ? null : stripePrice.product;
    const hasActiveProduct = isActiveProduct(stripeProduct);
    const resolvedProductId =
      typeof stripePrice.product === "string"
        ? stripePrice.product
        : stripeProduct?.id || null;
    const resolvedProductTaxCode = hasActiveProduct
      ? stripeProduct.tax_code || null
      : null;

    const checkoutConfig = {
      mode: "subscription" as const,
      billing_address_collection: "auto" as const,
      tax_id_collection_enabled: true,
      locale: "en" as const,
    };

    const checkoutMetadata = {
      organizationId: String(organizationId),
      workspaceId: String(organizationId),
      organization_id: String(organizationId),
      workspace_id: String(organizationId),
      userId: String(existingUser.id),
      plan: selectedPlan,
      selectedPlan,
      email: existingUser.email,
    };

    let workspaceCustomerId: string;
    try {
      const ensured = await ensureWorkspaceStripeCustomer({
        organizationId,
        userEmail: existingUser.email,
      });
      workspaceCustomerId = ensured.stripeCustomerId;
    } catch (ensureErr: unknown) {
      console.error("[STRIPE CHECKOUT] ensureWorkspaceStripeCustomer failed", {
        organizationId,
        message: ensureErr instanceof Error ? ensureErr.message : String(ensureErr),
      });
      return NextResponse.json(
        { error: "Unable to initialize billing for this workspace" },
        { status: 503 }
      );
    }

    const [billingForGuard] = await db
      .select()
      .from(organizationBilling)
      .where(eq(organizationBilling.organization_id, organizationId))
      .limit(1);
    const activeSubsForCustomer = await listActiveWorkspaceSubscriptions(
      stripe,
      workspaceCustomerId
    );
    if (activeSubsForCustomer.length > 1) {
      console.error("[STRIPE CHECKOUT] Multiple active subscriptions detected", {
        organizationId,
        customerId: workspaceCustomerId,
        activeSubscriptionIds: activeSubsForCustomer.map((sub) => sub.id),
      });
    }
    const { primary: primaryExistingSub } = analyzeWorkspaceSubscriptionsForCustomer({
      subscriptions: activeSubsForCustomer,
      preferredSubscriptionId: billingForGuard?.stripe_subscription_id ?? null,
      organizationId,
    });
    if (primaryExistingSub) {
      const currentPlanOnSub = getPlanFromWorkspaceSubscription(primaryExistingSub);
      if (currentPlanOnSub === selectedPlan) {
        return NextResponse.json({
          ok: true,
          noop: true,
          plan: selectedPlan,
          message: "Already on this plan",
        });
      }
      return NextResponse.json(
        {
          error: "Paid plan switches must use in-place subscription update.",
          code: "PAID_PLAN_SWITCH_MUST_USE_IN_PLACE_UPDATE",
          use_change_plan: true,
          subscription_id: primaryExistingSub.id,
        },
        { status: 409 }
      );
    }

    const customerInput = { customer: workspaceCustomerId };
    const hasCustomer = true;
    const customerId = workspaceCustomerId;
    const secretKeyMode = resolveStripeMode(process.env.STRIPE_SECRET_KEY);
    const publicKeyMode = resolveStripeMode(process.env.STRIPE_PUBLIC_KEY);

    logBillingTrace("checkout", {
      activeOrganizationIdUI: body?.activeWorkspaceOrgIdUI || null,
      checkoutOrganizationId: organizationId,
      webhookUpdatedOrganizationId: null,
      apiMeOrganizationId: null,
      apiWorkspacesActiveOrganizationId: null,
      can_use_pro_features: null,
      active_workspace_id_ui: body?.activeWorkspaceOrgIdUI || null,
      active_organization_id_ui: body?.activeWorkspaceOrgIdUI || null,
      selected_organization_id: organizationId,
      requested_organization_id: requestedOrganizationId || null,
      requested_org_allowed: canUseRequestedOrg,
      resolved_user_email: orgCtx.userEmail,
      mode: checkoutConfig.mode,
      stripe_secret_mode: secretKeyMode,
      stripe_public_mode: publicKeyMode,
      customer: customerInput,
      price_id: stripePrice.id,
      product_id: resolvedProductId,
      billing_address_collection: checkoutConfig.billing_address_collection,
      tax_id_collection: { enabled: checkoutConfig.tax_id_collection_enabled },
      locale: checkoutConfig.locale,
      hasCustomer,
      customerId,
      selectedPlan,
      workspaceId: organizationId,
      price_tax_behavior: stripePrice.tax_behavior || null,
      product_tax_code: resolvedProductTaxCode,
      session_metadata: checkoutMetadata,
      metadata_organization_id: checkoutMetadata.organizationId,
      metadata_workspace_id: checkoutMetadata.workspaceId,
      automatic_tax: { enabled: true },
    });

    if (process.env.NODE_ENV !== "production" && !resolvedProductTaxCode) {
      // Stripe Tax relies on product tax metadata in Dashboard for best accuracy.
      console.warn(
        "[STRIPE TAX WARNING] Product tax code is not set. Configure Stripe Product tax code in Stripe Dashboard (recommended for SaaS).",
        {
          product_id: resolvedProductId,
          price_id: stripePrice.id,
          price_tax_behavior: stripePrice.tax_behavior || null,
        }
      );
    }

    const sessionParams: Stripe.Checkout.SessionCreateParams = {
      mode: checkoutConfig.mode,
      ...customerInput,
      billing_address_collection: checkoutConfig.billing_address_collection,
      tax_id_collection: { enabled: checkoutConfig.tax_id_collection_enabled },
      automatic_tax: { enabled: true },
      locale: checkoutConfig.locale,

      // ✅ Kerää kortti heti, jotta trialin jälkeen veloitus lähtee automaattisesti
      payment_method_collection: "always",

      line_items: [
        {
          price: stripePrice.id,
          quantity: 1,
        },
      ],

      subscription_data: {
        metadata: checkoutMetadata,
      },

      // ✅ optional: helpottaa sun webhook/DB linkitystä myöhemmin
      // (ei riko nykylogiikkaa)
      client_reference_id: String(existingUser.id),
      metadata: checkoutMetadata,

      success_url: `${origin}/dashboard/settings?stripe=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/dashboard/settings?stripe=canceled`,
    };
    sessionParams.customer_update = {
      name: "auto",
      address: "auto",
    };
    const session = await stripe.checkout.sessions.create(sessionParams);

    logBillingTrace("checkout-created", {
      activeOrganizationIdUI: body?.activeWorkspaceOrgIdUI || null,
      checkoutOrganizationId: organizationId,
      webhookUpdatedOrganizationId: null,
      apiMeOrganizationId: null,
      apiWorkspacesActiveOrganizationId: null,
      can_use_pro_features: null,
      sessionId: session.id,
      metadataOrganizationId: checkoutMetadata.organizationId,
      metadataWorkspaceId: checkoutMetadata.workspaceId,
      plan: checkoutMetadata.plan,
      mode: checkoutConfig.mode,
      priceId: stripePrice.id,
      customer_email:
        typeof session.customer_email === "string" ? session.customer_email : existingUser.email,
      stripeCustomerId:
        typeof session.customer === "string" ? session.customer : workspaceCustomerId || null,
      stripeSubscriptionId:
        typeof session.subscription === "string" ? session.subscription : null,
      subscription_data_metadata: checkoutMetadata,
      stripe_secret_mode: secretKeyMode,
      stripe_public_mode: publicKeyMode,
    });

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
        ${session.id},
        ${checkoutMetadata.organizationId},
        ${checkoutMetadata.workspaceId},
        ${checkoutMetadata.userId},
        ${checkoutMetadata.plan},
        ${checkoutConfig.mode},
        ${stripePrice.id},
        ${typeof session.customer === "string" ? session.customer : workspaceCustomerId || null},
        ${typeof session.subscription === "string" ? session.subscription : null},
        ${new Date().toISOString()}
      )
      ON CONFLICT ("session_id")
      DO UPDATE SET
        "organization_id" = EXCLUDED."organization_id",
        "workspace_id" = EXCLUDED."workspace_id",
        "user_id" = EXCLUDED."user_id",
        "plan" = EXCLUDED."plan",
        "mode" = EXCLUDED."mode",
        "price_id" = EXCLUDED."price_id",
        "stripe_customer_id" = EXCLUDED."stripe_customer_id",
        "stripe_subscription_id" = EXCLUDED."stripe_subscription_id",
        "updated_at" = EXCLUDED."updated_at";
    `);

    return NextResponse.json({ url: session.url, sessionId: session.id });
  } catch (err: any) {
    console.error("[STRIPE CHECKOUT ERROR]", {
      message: err?.message || "Unknown error",
      code: err?.code || null,
      type: err?.type || null,
      selected_plan: debugSelectedPlan,
      workspace_id: debugWorkspaceId,
    });

    return NextResponse.json(
      {
        error: "Something went wrong",
      },
      { status: 500 }
    );
  }
}