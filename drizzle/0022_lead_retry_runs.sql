CREATE TABLE IF NOT EXISTS "lead_retry_runs" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" text,
  "trigger_type" text NOT NULL,
  "processed" integer NOT NULL DEFAULT 0,
  "succeeded" integer NOT NULL DEFAULT 0,
  "failed" integer NOT NULL DEFAULT 0,
  "skipped" integer NOT NULL DEFAULT 0,
  "created_at" text DEFAULT now()
);
