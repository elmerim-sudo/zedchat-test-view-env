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

    // Käytä samaa hostia mistä pyyntö tuli (www / apex / preview)
    const origin = new URL(req.url).origin;

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: existingUser.email,

      line_items: [
        {
          price: process.env.STRIPE_PRICE_ID!,
          quantity: 1,
        },
      ],

      // ✅ Tämä on pakollinen API-checkoutissa jos haluat verot Stripe Taxilla
      automatic_tax: { enabled: true },

      // ✅ Checkout kerää osoitteen verolaskentaa varten
      billing_address_collection: "required",

      // ✅ (valinnainen) yritysasiakkaille VAT ID -kenttä
      tax_id_collection: { enabled: true },

      // ✅ Paluu samaan domainiin (ei preview-redirect-bugia)
      success_url: `${origin}/dashboard/settings?stripe=success`,
      cancel_url: `${origin}/dashboard/settings?stripe=canceled`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err: any) {
    console.error("[STRIPE CHECKOUT ERROR]", err);

    // Palauta myös virheteksti clientille debuggausta varten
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