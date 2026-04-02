ALTER TABLE "chatBotMetadata"
ADD COLUMN IF NOT EXISTS "bot_avatar_url" text;--> statement-breakpoint
ALTER TABLE "chatBotMetadata"
ADD COLUMN IF NOT EXISTS "bot_avatar_path" text;
