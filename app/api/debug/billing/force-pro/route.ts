import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { isAuthorized } from "@/lib/isAuthorized";
import { userHasOrganizationAccess } from "@/lib/organization-context";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not available in production" }, { status: 403 });
  }

  const current = await isAuthorized();
  if (!current?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const organizationId = String(body?.organizationId || "").trim();
  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required" }, { status: 400 });
  }

  const canAccess = await userHasOrganizationAccess(current.email, organizationId);
  if (!canAccess) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const nowIso = new Date().toISOString();
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "organization_billing" (
      "organization_id" text PRIMARY KEY,
      "stripe_customer_id" text,
      "stripe_subscription_id" text,
      "plan" text NOT NULL DEFAULT 'free',
      "subscription_status" text,
      "trial_end" text,
      "current_period_end" text,
      "cancel_at_period_end" boolean DEFAULT false,
      "activated_at" text,
      "deactivated_at" text,
      "created_at" text DEFAULT now()
    );
  `);

  const result = await db.execute(sql`
    INSERT INTO "organization_billing" (
      "organization_id",
      "plan",
      "subscription_status",
      "activated_at",
      "deactivated_at"
    )
    VALUES (
      ${organizationId},
      'pro',
      'active',
      ${nowIso},
      NULL
    )
    ON CONFLICT ("organization_id")
    DO UPDATE SET
      "plan" = 'pro',
      "subscription_status" = 'active',
      "activated_at" = ${nowIso},
      "deactivated_at" = NULL
    RETURNING *;
  `);

  const row = (result as any)?.rows?.[0] || null;
  return NextResponse.json({
    ok: true,
    organizationId,
    updated: row,
    note: "Temporary debug helper. Remove when billing sync is verified.",
  });
}
