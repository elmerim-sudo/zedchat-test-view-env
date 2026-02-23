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

  if (!existingUser) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  // ✅ Hardfix prod-domainiin (ettei mene vercel previewyn)
  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://zedchat.app";

  const fiTaxRate = process.env.STRIPE_TAX_RATE_FI;
  if (!fiTaxRate) {
    return NextResponse.json(
      { error: "Missing STRIPE_TAX_RATE_FI env" },
      { status: 500 }
    );
  }

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer_email: existingUser.email,

    // ✅ Pakota laskutusosoite kysyttäväksi (veron laskentaa varten)
    billing_address_collection: "required",

    // ✅ Tallenna osoite customerille (hyödyllinen myöhemmin)
    customer_update: {
      address: "auto",
      name: "auto",
    },

    // ✅ ALV hinnan päälle (25.5 %)
    line_items: [
      {
        price: process.env.STRIPE_PRICE_ID!,
        quantity: 1,
        tax_rates: [fiTaxRate],
      },
    ],

    // ✅ Subscriptioniin sama verokanta jatkolaskuille
    subscription_data: {
      default_tax_rates: [fiTaxRate],
    },

    success_url: `${appUrl}/dashboard/settings?stripe=success`,
    cancel_url: `${appUrl}/dashboard/settings?stripe=canceled`,
  });

  return NextResponse.json({ url: session.url });
}