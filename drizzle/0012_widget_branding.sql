ALTER TABLE "chatBotMetadata"
ADD COLUMN IF NOT EXISTS "branding_enabled" boolean DEFAULT true NOT NULL;

ALTER TABLE "chatBotMetadata"
ADD COLUMN IF NOT EXISTS "branding_text" text DEFAULT 'Powered by ZedChat' NOT NULL;

ALTER TABLE "chatBotMetadata"
ADD COLUMN IF NOT EXISTS "branding_url" text DEFAULT 'https://zedchat.net' NOT NULL;

ALTER TABLE "chatBotMetadata"
ADD COLUMN IF NOT EXISTS "branding_open_in_new_tab" boolean DEFAULT true NOT NULL;
