import { db } from "@/db/client";
import { organizationBilling } from "@/db/schema";
import { isActiveWorkspacePro } from "@/lib/billing-access";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { eq, sql } from "drizzle-orm";

export async function requireProServer() {
  const orgCtx = await resolveActiveOrganizationContext();
  if (!orgCtx) {
    return { allowed: false };
  }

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

  const [billing] = await db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.organization_id, orgCtx.activeOrganizationId))
    .limit(1);

  const canUsePro = isActiveWorkspacePro({
    organization_id: orgCtx.activeOrganizationId,
    plan: billing?.plan ?? "free",
    subscription_status: billing?.subscription_status ?? null,
    current_period_end: billing?.current_period_end ?? null,
    trial_end: billing?.trial_end ?? null,
    cancel_at_period_end: billing?.cancel_at_period_end ?? false,
  });

  if (!canUsePro) {
    return { allowed: false };
  }

  return { allowed: true };
}
