ALTER TABLE github_credential ADD COLUMN rate_limited_until integer;
--> statement-breakpoint
CREATE TABLE bulk_sync_result (
  repository_id text PRIMARY KEY NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  position integer NOT NULL,
  status text NOT NULL CHECK (status IN ('complete', 'partial', 'failed', 'deferred')),
  message text NOT NULL,
  attempted_at text NOT NULL
);
