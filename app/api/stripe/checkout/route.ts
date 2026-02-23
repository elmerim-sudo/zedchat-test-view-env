import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { user } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { eq } from "drizzle-orm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

export async function POST(req: Request) {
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

    const origin = new URL(req.url).origin;

    const priceId = process.env.STRIPE_PRICE_ID;
    const taxRateId = process.env.STRIPE_TAX_RATE_FI;

    if (!priceId) {
      return NextResponse.json({ error: "Missing STRIPE_PRICE_ID" }, { status: 500 });
    }

    if (!taxRateId) {
      return NextResponse.json({ error: "Missing STRIPE_TAX_RATE_FI" }, { status: 500 });
    }

    // ✅ Optional: tarkista että tax rate löytyy (antaa heti selkeän virheen jos väärä/live-test mismatch)
    try {
      await stripe.taxRates.retrieve(taxRateId);
    } catch (e: any) {
      console.error("[STRIPE TAX RATE ERROR]", e);
      return NextResponse.json(
        {
          error: "Invalid STRIPE_TAX_RATE_FI",
          message: e?.message || "Tax rate retrieve failed",
          taxRateId,
        },
        { status: 500 }
      );
    }

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: existingUser.email,

      line_items: [
        {
          price: priceId,
          quantity: 1,
          tax_rates: [taxRateId], // ✅ pakotettu FI ALV
        },
      ],

      subscription_data: {
        default_tax_rates: [taxRateId], // ✅ myös jatkolaskuille
      },

      billing_address_collection: "required",
      tax_id_collection: { enabled: true },

      success_url: `${origin}/dashboard/settings?stripe=success`,
      cancel_url: `${origin}/dashboard/settings?stripe=canceled`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err: any) {
    console.error("[STRIPE CHECKOUT ERROR RAW]", err);
    console.error("[STRIPE CHECKOUT ERROR MESSAGE]", err?.message);
    return NextResponse.json(
      {
        error: "Stripe checkout failed",
        message: err?.message || "Unknown error",
      },
      { status: 500 }
    );
  }
}