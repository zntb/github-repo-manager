CREATE TABLE github_validator (
  repository_id text NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  credential_id text NOT NULL REFERENCES github_credential(id) ON DELETE CASCADE,
  credential_revision integer NOT NULL,
  endpoint text NOT NULL,
  representation text NOT NULL,
  etag text NOT NULL,
  snapshot text NOT NULL,
  PRIMARY KEY (credential_id, credential_revision, endpoint, representation, repository_id)
);
--> statement-breakpoint
CREATE INDEX validator_repository ON github_validator(repository_id);
