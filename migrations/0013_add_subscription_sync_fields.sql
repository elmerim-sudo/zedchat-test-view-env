ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "trial_end" text;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "cancel_at_period_end" boolean DEFAULT false;
