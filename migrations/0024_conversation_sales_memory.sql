ALTER TABLE "conversation"
ADD COLUMN IF NOT EXISTS "sales_memory_json" text;
