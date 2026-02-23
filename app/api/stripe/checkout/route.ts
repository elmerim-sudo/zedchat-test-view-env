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

    const taxRateId = process.env.STRIPE_TAX_RATE_FI;
    if (!taxRateId) {
      return NextResponse.json(
        { error: "Missing STRIPE_TAX_RATE_FI env var" },
        { status: 500 }
      );
    }

    // Debug: varmista että tax rate löytyy (ja on oikeassa modessa test/live)
    try {
      await stripe.taxRates.retrieve(taxRateId);
    } catch (e: any) {
      console.error("[STRIPE TAX RATE ERROR]", e);
      return NextResponse.json(
        {
          error: "Invalid STRIPE_TAX_RATE_FI",
          message: e?.message || "Tax rate not found",
          taxRateId,
        },
        { status: 500 }
      );
    }

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: existingUser.email,

      billing_address_collection: "required",
      tax_id_collection: { enabled: true },

      // ✅ Pakota ALV aina hinnan päälle
      line_items: [
        {
          price: process.env.STRIPE_PRICE_ID!,
          quantity: 1,
          tax_rates: [taxRateId],
        },
      ],

      // ✅ Sama verokanta myös jatkolaskuille
      subscription_data: {
        default_tax_rates: [taxRateId],
      },

      success_url: `${origin}/dashboard/settings?stripe=success`,
      cancel_url: `${origin}/dashboard/settings?stripe=canceled`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err: any) {
    console.error("[STRIPE CHECKOUT ERROR]", err);
    return NextResponse.json(
      {
        error: "Stripe checkout failed",
        message: err?.message || "Unknown error",
        type: err?.type || null,
        code: err?.code || null,
      },
      { status: 500 }
    );
  }
}