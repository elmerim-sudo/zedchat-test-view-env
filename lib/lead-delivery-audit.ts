import { db } from "@/db/client";
import { chatLeadDeliveryEvents } from "@/db/schema";
import { sql } from "drizzle-orm";

let deliveryAuditTableEnsured = false;

function clean(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

export async function ensureLeadDeliveryAuditTable() {
  if (deliveryAuditTableEnsured) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "chat_lead_delivery_events" (
      "id" text PRIMARY KEY DEFAULT gen_random_uuid(),
      "lead_id" text NOT NULL,
      "organization_id" text NOT NULL,
      "chatbot_id" text NOT NULL,
      "event_type" text NOT NULL,
      "message" text,
      "error_code" text,
      "error_detail" text,
      "created_at" text DEFAULT now()
    );
  `);
  deliveryAuditTableEnsured = true;
}

export async function logLeadDeliveryEvent(input: {
  leadId: string;
  organizationId: string;
  chatbotId: string;
  eventType:
    | "queued"
    | "send_attempt"
    | "sent"
    | "failed"
    | "retry_scheduled"
    | "retry_skipped";
  message?: string;
  errorCode?: string | null;
  errorDetail?: string | null;
}) {
  await ensureLeadDeliveryAuditTable();
  await db.insert(chatLeadDeliveryEvents).values({
    lead_id: clean(input.leadId, 120),
    organization_id: clean(input.organizationId, 120),
    chatbot_id: clean(input.chatbotId, 120),
    event_type: clean(input.eventType, 30),
    message: clean(input.message, 400) || null,
    error_code: clean(input.errorCode, 120) || null,
    error_detail: clean(input.errorDetail, 600) || null,
  });
}
