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
    const fiTaxRate = process.env.STRIPE_TAX_RATE_FI; // txr_xxx

    if (!priceId) {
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

    // ✅ HARD FIX: käytä samaa hostia mistä pyyntö tuli
    // (apex / www / preview), jotta paluu ei mene väärään domainiin
    const origin = new URL(req.url).origin;

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",

      // Luo/tunnista asiakas sähköpostilla
      customer_email: existingUser.email,

      // Pyydä laskutusosoite (hyvä talteen + selkeä checkout)
      billing_address_collection: "required",

      // (Valinnainen B2B)
      tax_id_collection: { enabled: true },

      line_items: [
        {
          price: priceId,
          quantity: 1,
          // ✅ Pakotettu Suomen ALV 25.5 %
          tax_rates: [fiTaxRate],
        },
      ],

      // ✅ Jatkolaskuille sama verokanta
      subscription_data: {
        default_tax_rates: [fiTaxRate],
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
        message: err?.message || "Unknown Stripe error",
        type: err?.type || null,
        code: err?.code || null,
      },
      { status: 500 }
    );
  }
}