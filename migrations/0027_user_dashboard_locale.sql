-- Dashboard UI language preference (nullable until user sets or first login sync)
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "dashboard_locale" text;
