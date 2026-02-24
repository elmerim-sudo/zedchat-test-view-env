import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { user } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { eq } from "drizzle-orm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

function getCanonicalAppUrl() {
  const raw = process.env.NEXT_PUBLIC_APP_URL || "https://zedchat.app";
  return raw.replace(/\/$/, "");
}

export async function POST() {
  try {
    const currentUser = await isAuthorized();

    if (!currentUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [existingUser] = await db
      .select()
      .from(user)
      .where(eq(user.email, currentUser.email!))
      .limit(1);

    if (!existingUser?.stripe_customer_id) {
      return NextResponse.json(
        { error: "No active subscription found" },
        { status: 400 }
      );
    }

    const appUrl = getCanonicalAppUrl();

    const portalSession = await stripe.billingPortal.sessions.create({
      customer: existingUser.stripe_customer_id,
      return_url: `${appUrl}/dashboard/settings`,
    });

    return NextResponse.json({ url: portalSession.url });
  } catch (err: any) {
    console.error("[STRIPE PORTAL ERROR]", err?.message || err);
    return NextResponse.json({ error: "Stripe portal failed" }, { status: 500 });
  }
}