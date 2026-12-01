CREATE TABLE environment_profile (
  id text PRIMARY KEY NOT NULL,
  repository_id text NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  label text NOT NULL COLLATE NOCASE,
  UNIQUE (repository_id, label)
);
--> statement-breakpoint
CREATE TABLE setup_item (
  id text PRIMARY KEY NOT NULL,
  profile_id text NOT NULL REFERENCES environment_profile(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('install', 'develop', 'runtime')),
  label text NOT NULL,
  value text NOT NULL
);
--> statement-breakpoint
CREATE INDEX setup_items_by_profile ON setup_item(profile_id);
--> statement-breakpoint
CREATE TABLE environment_variable (
  id text PRIMARY KEY NOT NULL,
  profile_id text NOT NULL REFERENCES environment_profile(id) ON DELETE CASCADE,
  name text NOT NULL,
  example text NOT NULL,
  secret_id text UNIQUE REFERENCES secret_record(id),
  UNIQUE (profile_id, name)
);
--> statement-breakpoint
CREATE TRIGGER delete_environment_secret AFTER DELETE ON environment_variable
  WHEN OLD.secret_id IS NOT NULL
BEGIN
  DELETE FROM secret_record WHERE id = OLD.secret_id;
END;
