import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { user } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { eq } from "drizzle-orm";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

export async function POST() {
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

  const portalSession = await stripe.billingPortal.sessions.create({
    customer: existingUser.stripe_customer_id,
    return_url: `${process.env.NEXT_PUBLIC_APP_URL}/dashboard/settings`,
    // vaihtoehtona täysin varma:
    // return_url: "https://zedchat.app/dashboard/settings",
  });

  return NextResponse.json({ url: portalSession.url });
}