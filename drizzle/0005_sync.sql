CREATE TABLE repository_sync (
  repository_id text PRIMARY KEY NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('complete', 'partial', 'failed', 'deferred')),
  message text NOT NULL,
  attempted_at text NOT NULL,
  completed_at text,
  metadata_checked_at text,
  commit_checked_at text,
  commit_state text NOT NULL CHECK (commit_state IN ('unknown', 'current', 'stale', 'empty')),
  commit_sha text,
  commit_subject text,
  commit_date text,
  commit_url text
);
