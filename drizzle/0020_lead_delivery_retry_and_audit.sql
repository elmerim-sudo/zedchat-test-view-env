ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "retry_count" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "max_retry_count" integer NOT NULL DEFAULT 3;
--> statement-breakpoint
ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "last_retry_at" text;
--> statement-breakpoint
ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "next_retry_at" text;
--> statement-breakpoint
ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "last_delivery_attempt_at" text;
--> statement-breakpoint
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
