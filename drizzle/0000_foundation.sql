CREATE TABLE vault (
  id integer PRIMARY KEY CHECK (id = 1),
  version integer NOT NULL,
  salt blob NOT NULL,
  scrypt_n integer NOT NULL,
  scrypt_r integer NOT NULL,
  scrypt_p integer NOT NULL,
  nonce blob NOT NULL,
  tag blob NOT NULL,
  wrapped_key blob NOT NULL
);
--> statement-breakpoint
CREATE TABLE secret_record (
  id text PRIMARY KEY NOT NULL,
  binding text NOT NULL UNIQUE,
  version integer NOT NULL,
  nonce blob NOT NULL,
  tag blob NOT NULL,
  ciphertext blob NOT NULL
);
--> statement-breakpoint
CREATE TABLE github_account (
  id text PRIMARY KEY NOT NULL,
  node_id text NOT NULL UNIQUE,
  login text NOT NULL,
  name text
);
--> statement-breakpoint
CREATE TABLE github_credential (
  id text PRIMARY KEY NOT NULL,
  account_id text NOT NULL REFERENCES github_account(id),
  label text NOT NULL,
  owner_kind text NOT NULL CHECK (owner_kind IN ('personal', 'organization')),
  resource_owner text NOT NULL,
  secret_id text NOT NULL UNIQUE REFERENCES secret_record(id),
  revision integer NOT NULL DEFAULT 1,
  validation text NOT NULL,
  validated_at text NOT NULL
);
--> statement-breakpoint
CREATE INDEX credential_account ON github_credential(account_id);
--> statement-breakpoint
CREATE TABLE repository (
  id text PRIMARY KEY NOT NULL,
  node_id text NOT NULL UNIQUE,
  name text NOT NULL,
  full_name text NOT NULL,
  owner text NOT NULL,
  description text,
  visibility text NOT NULL CHECK (visibility IN ('public', 'private', 'internal')),
  web_url text NOT NULL,
  archived integer NOT NULL,
  fork integer NOT NULL,
  default_branch text NOT NULL,
  github_created_at text NOT NULL,
  github_updated_at text,
  github_pushed_at text,
  local_edited_at text
);
--> statement-breakpoint
CREATE TABLE repository_credential (
  repository_id text NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  credential_id text NOT NULL REFERENCES github_credential(id) ON DELETE CASCADE,
  access text NOT NULL,
  checked_at text NOT NULL,
  last_success_at text,
  preferred integer NOT NULL DEFAULT 0,
  PRIMARY KEY (repository_id, credential_id)
);
--> statement-breakpoint
CREATE INDEX repository_credential_reverse ON repository_credential(credential_id);
--> statement-breakpoint
CREATE UNIQUE INDEX one_preferred_credential ON repository_credential(repository_id) WHERE preferred = 1;
