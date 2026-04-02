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
