DROP TABLE IF EXISTS "chat_lead_delivery_events";

ALTER TABLE "chat_leads"
DROP COLUMN IF EXISTS "last_delivery_attempt_at";

ALTER TABLE "chat_leads"
DROP COLUMN IF EXISTS "next_retry_at";

ALTER TABLE "chat_leads"
DROP COLUMN IF EXISTS "last_retry_at";

ALTER TABLE "chat_leads"
DROP COLUMN IF EXISTS "max_retry_count";

ALTER TABLE "chat_leads"
DROP COLUMN IF EXISTS "retry_count";
