ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "lead_answers_json" text;
ALTER TABLE "chat_leads"
ADD COLUMN IF NOT EXISTS "lead_email_context_json" text;
