import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { user } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { eq } from "drizzle-orm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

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

    if (!existingUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const appUrl =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://zedchat.app";

    const stripePriceId = process.env.STRIPE_PRICE_ID;
    const fiTaxRate = process.env.STRIPE_TAX_RATE_FI;

    if (!stripePriceId) {
      return NextResponse.json(
        { error: "Missing STRIPE_PRICE_ID env" },
        { status: 500 }
      );
    }

    if (!fiTaxRate) {
      return NextResponse.json(
        { error: "Missing STRIPE_TAX_RATE_FI env" },
        { status: 500 }
      );
    }

    if (!fiTaxRate.startsWith("txr_")) {
      return NextResponse.json(
        { error: "Invalid STRIPE_TAX_RATE_FI (must start with txr_)" },
        { status: 500 }
      );
    }

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",

      // ✅ Käytä olemassa olevaa customeria jos löytyy (paras)
      ...(existingUser.stripe_customer_id
        ? { customer: existingUser.stripe_customer_id }
        : { customer_email: existingUser.email }),

      // ✅ Kysy laskutusosoite (hyvä verolle + laskutukseen)
      billing_address_collection: "required",

      // ✅ Päivitä asiakkaan tiedot Stripeen
      customer_update: {
        address: "auto",
        name: "auto",
      },

      line_items: [
        {
          price: stripePriceId,
          quantity: 1,
          // ✅ ALV 25.5 % hinnan päälle
          tax_rates: [fiTaxRate],
        },
      ],

      // ✅ Sama verokanta myös jatkuvaan tilaukseen
      subscription_data: {
        default_tax_rates: [fiTaxRate],
      },

      success_url: `${appUrl}/dashboard/settings?stripe=success`,
      cancel_url: `${appUrl}/dashboard/settings?stripe=canceled`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err: any) {
    console.error("[STRIPE CHECKOUT ERROR]", err);

    // Stripe-virheet näkyviin kunnolla
    const message =
      err?.raw?.message ||
      err?.message ||
      "Failed to create Stripe Checkout session";

    return NextResponse.json({ error: message }, { status: 500 });
  }
}