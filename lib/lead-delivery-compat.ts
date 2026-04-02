import { db } from "@/db/client";
import { sql } from "drizzle-orm";

let leadDeliveryColumnsEnsured = false;

export async function ensureLeadDeliveryCompatibilityColumns() {
  if (leadDeliveryColumnsEnsured) return;
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "retry_count" integer NOT NULL DEFAULT 0;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "max_retry_count" integer NOT NULL DEFAULT 3;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "last_retry_at" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "next_retry_at" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "last_delivery_attempt_at" text;
  `);
  leadDeliveryColumnsEnsured = true;
}
