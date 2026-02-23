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

    // ✅ HARD FIX: käytä samaa hostia mistä pyyntö tuli (apex/www/preview)
    const origin = new URL(req.url).origin;

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",

      // ✅ käytä olemassa olevaa customeria jos on
      ...(existingUser.stripe_customer_id
        ? { customer: existingUser.stripe_customer_id }
        : { customer_email: existingUser.email }),

      line_items: [
        {
          price: process.env.STRIPE_PRICE_ID!,
          quantity: 1,
        },
      ],

      // ✅ verot automaattisesti (näkyy checkoutissa)
      automatic_tax: { enabled: true },

      // ✅ tarvitaan verolaskentaan
      billing_address_collection: "required",

      // ✅ päivitä osoite/customer Stripeen
      customer_update: {
        address: "auto",
        name: "auto",
      },

      // ✅ valinnainen mutta hyvä yritysasiakkaille
      tax_id_collection: { enabled: true },

      // ✅ paluu samaan domainiin
      success_url: `${origin}/dashboard/settings?stripe=success`,
      cancel_url: `${origin}/dashboard/settings?stripe=canceled`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err: any) {
    console.error("[STRIPE CHECKOUT ERROR]", err);

    return NextResponse.json(
      {
        error:
          err?.raw?.message ||
          err?.message ||
          "Stripe checkout failed",
      },
      { status: 500 }
    );
  }
}