import { db } from "@/db/client";
import { organizationMessageUsage } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";

export type OrganizationUsageRow = {
  organization_id: string;
  period_start: string;
  period_end: string;
  user_message_count: number;
  assistant_message_count: number;
  total_message_count: number;
  updated_at: string | null;
};

export function getCurrentUsagePeriodStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
}

export function getCurrentUsagePeriodEnd(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
}

export async function ensureOrganizationMessageUsageTable() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "organization_message_usage" (
      "id" text PRIMARY KEY DEFAULT gen_random_uuid(),
      "organization_id" text NOT NULL,
      "period_start" text NOT NULL,
      "period_end" text NOT NULL,
      "user_message_count" integer NOT NULL DEFAULT 0,
      "assistant_message_count" integer NOT NULL DEFAULT 0,
      "total_message_count" integer NOT NULL DEFAULT 0,
      "updated_at" text DEFAULT now(),
      "created_at" text DEFAULT now(),
      UNIQUE ("organization_id", "period_start")
    );
  `);
}

export async function getOrCreateOrganizationMessageUsage(params: {
  organizationId: string;
  now?: Date;
}): Promise<OrganizationUsageRow> {
  const now = params.now ?? new Date();
  const periodStart = getCurrentUsagePeriodStart(now).toISOString();
  const periodEnd = getCurrentUsagePeriodEnd(now).toISOString();

  await db
    .insert(organizationMessageUsage)
    .values({
      organization_id: params.organizationId,
      period_start: periodStart,
      period_end: periodEnd,
      user_message_count: 0,
      assistant_message_count: 0,
      total_message_count: 0,
      updated_at: new Date().toISOString(),
    })
    .onConflictDoNothing({
      target: [organizationMessageUsage.organization_id, organizationMessageUsage.period_start],
    });

  const [row] = await db
    .select()
    .from(organizationMessageUsage)
    .where(
      and(
        eq(organizationMessageUsage.organization_id, params.organizationId),
        eq(organizationMessageUsage.period_start, periodStart)
      )
    )
    .limit(1);

  return row as OrganizationUsageRow;
}

export async function getOrganizationMonthlyMessageUsage(params: {
  organizationId: string;
  now?: Date;
}): Promise<OrganizationUsageRow> {
  return getOrCreateOrganizationMessageUsage(params);
}

export async function incrementOrganizationMessageUsage(params: {
  organizationId: string;
  userCount?: number;
  assistantCount?: number;
  now?: Date;
}) {
  const userCount = Math.max(0, params.userCount ?? 0);
  const assistantCount = Math.max(0, params.assistantCount ?? 0);
  if (userCount === 0 && assistantCount === 0) return;

  const now = params.now ?? new Date();
  const periodStart = getCurrentUsagePeriodStart(now).toISOString();
  const periodEnd = getCurrentUsagePeriodEnd(now).toISOString();

  await db.execute(sql`
    INSERT INTO "organization_message_usage" (
      "organization_id",
      "period_start",
      "period_end",
      "user_message_count",
      "assistant_message_count",
      "total_message_count",
      "updated_at"
    )
    VALUES (
      ${params.organizationId},
      ${periodStart},
      ${periodEnd},
      ${userCount},
      ${assistantCount},
      ${userCount + assistantCount},
      ${new Date().toISOString()}
    )
    ON CONFLICT ("organization_id", "period_start")
    DO UPDATE SET
      "user_message_count" = "organization_message_usage"."user_message_count" + ${userCount},
      "assistant_message_count" = "organization_message_usage"."assistant_message_count" + ${assistantCount},
      "total_message_count" = "organization_message_usage"."total_message_count" + ${
        userCount + assistantCount
      },
      "updated_at" = ${new Date().toISOString()};
  `);
}
