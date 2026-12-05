CREATE TABLE repository_organization (
  repository_id TEXT PRIMARY KEY NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  personal_tags TEXT NOT NULL DEFAULT '[]'
);
--> statement-breakpoint
CREATE TABLE catalogue_view (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  query TEXT NOT NULL
);
