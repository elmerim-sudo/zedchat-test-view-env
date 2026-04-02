DROP TABLE IF EXISTS "organization_billing";
ALTER TABLE "metadata" DROP COLUMN IF EXISTS "organization_id";
ALTER TABLE "conversation" DROP COLUMN IF EXISTS "organization_id";
ALTER TABLE "sections" DROP COLUMN IF EXISTS "organization_id";
ALTER TABLE "knowledge_source" DROP COLUMN IF EXISTS "organization_id";
ALTER TABLE "chatBotMetadata" DROP COLUMN IF EXISTS "organization_id";
