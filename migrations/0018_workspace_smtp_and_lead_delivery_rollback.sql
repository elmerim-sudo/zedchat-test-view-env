ALTER TABLE "chat_leads"
DROP COLUMN IF EXISTS "delivery_error";

ALTER TABLE "chat_leads"
DROP COLUMN IF EXISTS "delivered_at";

ALTER TABLE "chat_leads"
DROP COLUMN IF EXISTS "delivery_status";

DROP TABLE IF EXISTS "workspace_smtp_settings";
