import { db } from "@/db/client";
import { chatCtaEvents } from "@/db/schema";
import { sql } from "drizzle-orm";

type CtaType = "lead" | "product" | "booking";
type CtaVariant = "primary" | "secondary";
type SourceMode = "lead" | "product" | "booking" | "none";
type EventType = "shown" | "clicked";
let ctaEventsTableEnsured = false;

export async function ensureChatCtaEventsTable() {
  if (ctaEventsTableEnsured) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "chat_cta_events" (
      "id" text PRIMARY KEY DEFAULT gen_random_uuid(),
      "organization_id" text NOT NULL,
      "chatbot_id" text NOT NULL,
      "conversation_id" text NOT NULL,
      "cta_type" text NOT NULL,
      "cta_variant" text,
      "cta_label" text,
      "cta_url" text,
      "recommended_option_name" text,
      "recommendation_reason" text,
      "source_mode" text NOT NULL DEFAULT 'none',
      "event_type" text NOT NULL,
      "created_at" text DEFAULT now()
    );
  `);
  await db.execute(sql`
    ALTER TABLE "chat_cta_events" ADD COLUMN IF NOT EXISTS "cta_variant" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_cta_events" ADD COLUMN IF NOT EXISTS "recommended_option_name" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_cta_events" ADD COLUMN IF NOT EXISTS "recommendation_reason" text;
  `);
  ctaEventsTableEnsured = true;
}

function clean(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

export async function insertCtaEvent(input: {
  organizationId: string;
  chatbotId: string;
  conversationId: string;
  ctaType: CtaType;
  ctaVariant?: CtaVariant;
  ctaLabel?: string;
  ctaUrl?: string;
  recommendedOptionName?: string;
  recommendationReason?: string;
  sourceMode: SourceMode;
  eventType: EventType;
}) {
  await ensureChatCtaEventsTable();
  await db.insert(chatCtaEvents).values({
    organization_id: clean(input.organizationId, 120),
    chatbot_id: clean(input.chatbotId, 120),
    conversation_id: clean(input.conversationId, 120),
    cta_type: clean(input.ctaType, 30),
    cta_variant: clean(input.ctaVariant, 30) || null,
    cta_label: clean(input.ctaLabel, 160) || null,
    cta_url: clean(input.ctaUrl, 500) || null,
    recommended_option_name: clean(input.recommendedOptionName, 200) || null,
    recommendation_reason: clean(input.recommendationReason, 400) || null,
    source_mode: clean(input.sourceMode, 30) || "none",
    event_type: clean(input.eventType, 20),
  });
}
