ALTER TABLE "chatBotMetadata"
ADD COLUMN IF NOT EXISTS "sales_outcome_enabled" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "chatBotMetadata"
ADD COLUMN IF NOT EXISTS "sales_outcome_mode" text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE "chatBotMetadata"
ADD COLUMN IF NOT EXISTS "sales_profile_json" text;
