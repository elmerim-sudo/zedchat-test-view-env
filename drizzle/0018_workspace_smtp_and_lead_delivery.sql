CREATE TABLE IF NOT EXISTS "workspace_smtp_settings" (
  "organization_id" text PRIMARY KEY,
  "smtp_enabled" boolean NOT NULL DEFAULT false,
  "smtp_host" text,
  "smtp_port" text,
  "smtp_secure" boolean NOT NULL DEFAULT false,
  "smtp_username" text,
  "smtp_password_encrypted" text,
  "smtp_from_email" text,
  "smtp_from_name" text,
  "smtp_reply_to" text,
  "smtp_use_custom_sender" boolean NOT NULL DEFAULT false,
  "updated_by_email" text,
  "updated_at" text DEFAULT now(),
  "created_at" text DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "delivery_status" text NOT NULL DEFAULT 'pending';
--> statement-breakpoint
ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "delivered_at" text;
--> statement-breakpoint
ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "delivery_error" text;
