ALTER TABLE "chatBotMetadata" ADD COLUMN IF NOT EXISTS "organization_id" text;--> statement-breakpoint
ALTER TABLE "knowledge_source" ADD COLUMN IF NOT EXISTS "organization_id" text;--> statement-breakpoint
ALTER TABLE "sections" ADD COLUMN IF NOT EXISTS "organization_id" text;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN IF NOT EXISTS "organization_id" text;--> statement-breakpoint
ALTER TABLE "metadata" ADD COLUMN IF NOT EXISTS "organization_id" text;--> statement-breakpoint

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
