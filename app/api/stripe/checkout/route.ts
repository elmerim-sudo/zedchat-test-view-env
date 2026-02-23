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

    const taxRateId = process.env.STRIPE_TAX_RATE_FI;
    if (!taxRateId) {
      return NextResponse.json(
        { error: "Missing STRIPE_TAX_RATE_FI env" },
        { status: 500 }
      );
    }

    // Käytä samaa hostia mistä pyyntö tuli (fixaa prod/preview/domain-ongelmia)
    const origin = new URL(req.url).origin;

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: existingUser.email,

      line_items: [
        {
          price: process.env.STRIPE_PRICE_ID!,
          quantity: 1,
          tax_rates: [taxRateId], // ✅ pakotettu FI ALV checkoutiin
        },
      ],

      subscription_data: {
        default_tax_rates: [taxRateId], // ✅ sama ALV myös uusille laskuille jatkossa
      },

      billing_address_collection: "required",
      tax_id_collection: { enabled: true },

      success_url: `${origin}/dashboard/settings?stripe=success`,
      cancel_url: `${origin}/dashboard/settings?stripe=canceled`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error("[STRIPE CHECKOUT ERROR]", err);
    return NextResponse.json(
      { error: "Stripe checkout failed" },
      { status: 500 }
    );
  }
}