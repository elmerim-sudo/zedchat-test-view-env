ALTER TABLE "chat_cta_events"
ADD COLUMN IF NOT EXISTS "recommended_option_name" text;

ALTER TABLE "chat_cta_events"
ADD COLUMN IF NOT EXISTS "recommendation_reason" text;
