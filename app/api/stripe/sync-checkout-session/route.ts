import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { user } from "@/db/schema";
import { resolveActiveOrganizationContext, userHasOrganizationAccess } from "@/lib/organization-context";
import {
  ensureBillingColumns,
  ensureStripeCheckoutLinksTable,
  syncWorkspaceSubscriptionFromStripe,
  upsertStripeCheckoutLink,
} from "@/lib/stripe-workspace-sync";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

/**
 * When Stripe webhooks are not delivered (e.g. local dev without stripe listen),
 * the success redirect can still carry CHECKOUT_SESSION_ID. This route retrieves
 * the completed session from Stripe and runs the same DB sync as checkout.session.completed.
 */
export async function POST(req: Request) {
  const orgCtx = await resolveActiveOrganizationContext();
  if (!orgCtx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const sessionId = String(body?.sessionId || "").trim();
  if (!sessionId) {
    return NextResponse.json({ error: "Missing sessionId" }, { status: 400 });
  }

  const [dbUser] = await db
    .select()
    .from(user)
    .where(eq(user.email, orgCtx.userEmail))
    .limit(1);
  if (!dbUser) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: "Stripe retrieve failed", message }, { status: 502 });
  }

  const meta = (session.metadata ?? {}) as Record<string, string>;
  const billingOrgId = meta.organizationId || meta.workspaceId || null;
  if (!billingOrgId) {
    return NextResponse.json({ error: "Session missing organization metadata" }, { status: 400 });
  }

  const allowed = await userHasOrganizationAccess(orgCtx.userEmail, billingOrgId);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const refOk =
    !session.client_reference_id || String(session.client_reference_id) === String(dbUser.id);
  if (!refOk) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (session.status !== "complete") {
    return NextResponse.json({
      ok: false,
      reason: "session_not_complete",
      status: session.status,
      payment_status: session.payment_status,
    });
  }

  const subscriptionId =
    typeof session.subscription === "string"
      ? session.subscription
      : session.subscription && typeof session.subscription === "object"
        ? session.subscription.id
        : null;

  if (!subscriptionId) {
    return NextResponse.json({
      ok: false,
      reason: "no_subscription_on_session",
    });
  }

  await ensureBillingColumns();
  await ensureStripeCheckoutLinksTable();

  const sessionOrganizationId = meta.organizationId || meta.workspaceId || null;
  await upsertStripeCheckoutLink({
    sessionId: session.id,
    organizationId: sessionOrganizationId,
    workspaceId: meta.workspaceId || null,
    plan: meta.plan || meta.selectedPlan || null,
    mode: session.mode || null,
    priceId: null,
    userId: meta.userId || null,
    customerId: typeof session.customer === "string" ? session.customer : null,
    subscriptionId,
  });

  const subscription = await stripe.subscriptions.retrieve(subscriptionId);

  await syncWorkspaceSubscriptionFromStripe({
    eventType: "checkout.session.completed",
    eventId: `return_sync_${session.id}`,
    session,
    subscription,
    sessionId: session.id,
    customerId: typeof session.customer === "string" ? session.customer : null,
    fallbackStatus: "active",
  });

  return NextResponse.json({ ok: true, organizationId: billingOrgId });
}
