import { db } from "@/db/client";
import { leadRetryRuns } from "@/db/schema";
import { sql } from "drizzle-orm";

let leadRetryRunsEnsured = false;

function clean(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

export async function ensureLeadRetryRunsTable() {
  if (leadRetryRunsEnsured) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "lead_retry_runs" (
      "id" text PRIMARY KEY DEFAULT gen_random_uuid(),
      "organization_id" text,
      "trigger_type" text NOT NULL,
      "processed" integer NOT NULL DEFAULT 0,
      "succeeded" integer NOT NULL DEFAULT 0,
      "failed" integer NOT NULL DEFAULT 0,
      "skipped" integer NOT NULL DEFAULT 0,
      "created_at" text DEFAULT now()
    );
  `);
  leadRetryRunsEnsured = true;
}

export async function insertLeadRetryRun(input: {
  id: string;
  organizationId?: string | null;
  triggerType: "manual" | "cron";
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  createdAt: string;
}) {
  await ensureLeadRetryRunsTable();
  await db.insert(leadRetryRuns).values({
    id: clean(input.id, 120),
    organization_id: clean(input.organizationId, 120) || null,
    trigger_type: input.triggerType,
    processed: input.processed,
    succeeded: input.succeeded,
    failed: input.failed,
    skipped: input.skipped,
    created_at: input.createdAt,
  });
}
