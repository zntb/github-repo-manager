CREATE TABLE repository_note (
  id text PRIMARY KEY NOT NULL,
  repository_id text NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
--> statement-breakpoint
CREATE INDEX note_repository ON repository_note(repository_id);
