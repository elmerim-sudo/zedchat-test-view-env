ALTER TABLE "chatBotMetadata"
DROP COLUMN IF EXISTS "sales_profile_json";

ALTER TABLE "chatBotMetadata"
DROP COLUMN IF EXISTS "sales_outcome_mode";

ALTER TABLE "chatBotMetadata"
DROP COLUMN IF EXISTS "sales_outcome_enabled";
