ALTER TABLE "chat_cta_events"
DROP COLUMN IF EXISTS "recommendation_reason";

ALTER TABLE "chat_cta_events"
DROP COLUMN IF EXISTS "recommended_option_name";
