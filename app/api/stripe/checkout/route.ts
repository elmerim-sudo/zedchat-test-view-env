import Stripe from "stripe";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { user } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { eq } from "drizzle-orm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ✅ Set apiVersion explicitly (recommended)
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
      return NextResponse.json(
        { error: "Missing STRIPE_PRICE_ID" },
        { status: 500 }
      );
    }

    if (!taxRateId) {
      return NextResponse.json(
        { error: "Missing STRIPE_TAX_RATE_FI" },
        { status: 500 }
      );
    }

    // Varmista että tax rate löytyy (helpottaa debugia)
    await stripe.taxRates.retrieve(taxRateId);

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: existingUser.email,

      billing_address_collection: "required",
      tax_id_collection: { enabled: true },

      // ✅ Kerää kortti heti, jotta trialin jälkeen veloitus lähtee automaattisesti
      payment_method_collection: "always",

      line_items: [
        {
          price: priceId,
          quantity: 1,
          tax_rates: [taxRateId], // ✅ ALV aina mukaan
        },
      ],

      subscription_data: {
        // ✅ Trial 7 päivää (Stripen ohjeiden mukaisesti)
        trial_period_days: 7,

        // ✅ Jos trial loppuu eikä maksutapaa ole -> peruuntuu heti
        // (hyvä failsafe vaikka payment_method_collection="always" yleensä hoitaa kortin)
        trial_settings: {
          end_behavior: {
            missing_payment_method: "cancel",
          },
        },

        // ✅ myös jatkolaskuihin
        default_tax_rates: [taxRateId],
      },

      // ✅ optional: helpottaa sun webhook/DB linkitystä myöhemmin
      // (ei riko nykylogiikkaa)
      client_reference_id: String(existingUser.id),
      metadata: {
        userId: String(existingUser.id),
        email: existingUser.email,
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
        code: err?.code || null,
        type: err?.type || null,
      },
      { status: 500 }
    );
  }
}