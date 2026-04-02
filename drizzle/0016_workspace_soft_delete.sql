CREATE TABLE IF NOT EXISTS "workspace_deletions" (
  "organization_id" text PRIMARY KEY,
  "deleted_at" text NOT NULL DEFAULT now(),
  "deleted_by_email" text NOT NULL,
  "reason" text
);
