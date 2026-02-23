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

    // ✅ HARD FIX: käytä nykyistä hostia (www / apex / preview)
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

      // ✅ ALV / verot näkyviin ja lasketaan automaattisesti
      automatic_tax: { enabled: true },

      // ✅ Stripe tarvitsee osoitteen verolaskentaan
      billing_address_collection: "required",

      // (valinnainen mutta hyödyllinen B2B:lle)
      tax_id_collection: { enabled: true },

      // ✅ HARD FIX: paluu samaan domainiin mistä checkout avattiin
      success_url: `${origin}/dashboard/settings?stripe=success`,
      cancel_url: `${origin}/dashboard/settings?stripe=canceled`,
    });

    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error("[STRIPE CHECKOUT ERROR]", err);
    return NextResponse.json({ error: "Stripe checkout failed" }, { status: 500 });
  }
}