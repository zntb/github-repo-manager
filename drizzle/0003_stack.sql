CREATE TABLE stack_detection (
  repository_id text PRIMARY KEY NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  source_sha text,
  version integer NOT NULL,
  status text NOT NULL CHECK (status IN ('complete', 'partial', 'empty')),
  primary_stack text NOT NULL,
  tags text NOT NULL,
  evidence text NOT NULL,
  checked_at text NOT NULL
);
--> statement-breakpoint
CREATE TABLE stack_override (
  repository_id text PRIMARY KEY NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  primary_stack text,
  additions text NOT NULL,
  suppressions text NOT NULL
);
