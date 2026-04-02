ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chat_cta_events" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" text NOT NULL,
  "chatbot_id" text NOT NULL,
  "conversation_id" text NOT NULL,
  "cta_type" text NOT NULL,
  "cta_label" text,
  "cta_url" text,
  "source_mode" text NOT NULL DEFAULT 'none',
  "event_type" text NOT NULL,
  "created_at" text DEFAULT now()
);
