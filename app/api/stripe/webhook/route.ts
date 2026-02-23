import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { user } from "@/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

export async function POST(req: Request) {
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
  } catch (err) {
    console.error("Webhook signature verification failed:", err);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    // 🔥 Maksu onnistui (luotettavin aktivointi)
    if (event.type === "invoice.paid") {
      const invoice = event.data.object as Stripe.Invoice;

      await db
        .update(user)
        .set({
          plan: "pro",
          subscription_status: "active",
        })
        .where(eq(user.stripe_customer_id, invoice.customer as string));
    }

    // 🔥 Checkout completed (tallenna customer ID varmuuden vuoksi)
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;

      await db
        .update(user)
        .set({
          stripe_customer_id: session.customer as string,
        })
        .where(eq(user.email, session.customer_email!));
    }

    // 🔥 Maksu epäonnistui
    if (event.type === "invoice.payment_failed") {
      const invoice = event.data.object as Stripe.Invoice;

      await db
        .update(user)
        .set({
          subscription_status: "past_due",
        })
        .where(eq(user.stripe_customer_id, invoice.customer as string));
    }

    // 🔥 Subscription peruttu
    if (event.type === "customer.subscription.deleted") {
      const subscription = event.data.object as Stripe.Subscription;

      await db
        .update(user)
        .set({
          plan: "free",
          subscription_status: "canceled",
        })
        .where(eq(user.stripe_customer_id, subscription.customer as string));
    }

  } catch (err) {
    console.error("Webhook DB update error:", err);
    return NextResponse.json({ error: "DB error" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
