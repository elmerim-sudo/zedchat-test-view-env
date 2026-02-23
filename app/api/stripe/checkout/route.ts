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

    const priceId = process.env.STRIPE_PRICE_ID;
    const fiTaxRate = process.env.STRIPE_TAX_RATE_FI;

    if (!priceId) {
      return NextResponse.json({ error: "Missing STRIPE_PRICE_ID env" }, { status: 500 });
    }

    if (!fiTaxRate) {
      return NextResponse.json({ error: "Missing STRIPE_TAX_RATE_FI env" }, { status: 500 });
    }

    // ✅ HARD FIX: käytä samaa hostia mistä checkout avattiin (apex/www/preview)
    const origin = new URL(req.url).origin;

    // ✅ Varmista että customer on olemassa (tärkeä customer_updatea varten + billing portalia varten)
    let stripeCustomerId = existingUser.stripe_customer_id || null;

    if (!stripeCustomerId) {
      const customer = await stripe.customers.create({
        email: existingUser.email,
        name: existingUser.name || undefined,
        metadata: {
          app_user_email: existingUser.email,
        },
      });

      stripeCustomerId = customer.id;

      await db
        .update(user)
        .set({ stripe_customer_id: stripeCustomerId })
        .where(eq(user.id, existingUser.id));
    }

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",

      // ✅ käytä customer (ei customer_email), jotta customer_update toimii
      customer: stripeCustomerId,

      // ✅ Kerää osoite -> hyödyllinen laskutukseen
      billing_address_collection: "required",

      // ✅ Nyt tämä on sallittu, koska customer annettu
      customer_update: {
        address: "auto",
        name: "auto",
      },

      // (valinnainen B2B)
      tax_id_collection: { enabled: true },

      // ✅ Suomen ALV hinnan päälle (manuaalinen tax rate)
      line_items: [
        {
          price: priceId,
          quantity: 1,
          tax_rates: [fiTaxRate],
        },
      ],

      // ✅ Sama verokanta myös jatkolaskuille (subscription invoices)
      subscription_data: {
        default_tax_rates: [fiTaxRate],
      },

      // ✅ Paluu samaan domainiin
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
      },
      { status: 500 }
    );
  }
}