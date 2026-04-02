DROP TABLE IF EXISTS "chat_cta_events";

ALTER TABLE "chat_leads"
DROP COLUMN IF EXISTS "organization_id";
