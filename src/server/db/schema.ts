import "server-only";
import { sql } from "drizzle-orm";
import { blob, check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { ForkParent, RemoteRepository } from "../../lib/repository";
import type { AccessCheck } from "../../lib/credentials";
import type { Detection, PrimaryStack, StackEvidence, StackTag } from "../../lib/stack";
import type { BulkItemResult, BulkMode, BulkPauseReason, BulkPhase, BulkStatus, CommitState, SyncFailureCode, SyncStatus } from "../../lib/sync";

// Keep receipts independent of the records so replay cannot undo a deletion.
export const saveOperations = sqliteTable("save_operation", {
  sequence: integer().primaryKey(),
  operationId: text("operation_id").notNull().unique(),
  kind: text({ enum: ["note", "credential"] }).notNull(),
  resultId: text("result_id"),
}, table => [check("save_operation_kind", sql`${table.kind} in ('note', 'credential')`)]);

export const vault = sqliteTable("vault", {
  id: integer().primaryKey(),
  version: integer().notNull(),
  salt: blob({ mode: "buffer" }).notNull(),
  scryptN: integer("scrypt_n").notNull(),
  scryptR: integer("scrypt_r").notNull(),
  scryptP: integer("scrypt_p").notNull(),
  nonce: blob({ mode: "buffer" }).notNull(),
  tag: blob({ mode: "buffer" }).notNull(),
  wrappedKey: blob("wrapped_key", { mode: "buffer" }).notNull(),
}, (table) => [check("vault_singleton", sql`${table.id} = 1`)]);

export const secrets = sqliteTable("secret_record", {
  id: text().primaryKey().notNull(),
  binding: text().notNull().unique(),
  version: integer().notNull(),
  nonce: blob({ mode: "buffer" }).notNull(),
  tag: blob({ mode: "buffer" }).notNull(),
  ciphertext: blob({ mode: "buffer" }).notNull(),
});

export const accounts = sqliteTable("github_account", {
  id: text().primaryKey().notNull(),
  nodeId: text("node_id").notNull().unique(),
  login: text().notNull(),
  name: text(),
});

export const credentials = sqliteTable("github_credential", {
  id: text().primaryKey().notNull(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  label: text().notNull(),
  ownerKind: text("owner_kind", { enum: ["personal", "organization"] }).notNull(),
  resourceOwner: text("resource_owner").notNull(),
  secretId: text("secret_id").notNull().unique().references(() => secrets.id),
  revision: integer().notNull().default(1),
  validation: text().notNull(),
  validatedAt: text("validated_at").notNull(),
  accessCheck: text("access_check", { mode: "json" }).$type<AccessCheck>(),
  rateLimitedUntil: integer("rate_limited_until"),
}, (table) => [
  index("credential_account").on(table.accountId),
  check("credential_owner_kind", sql`${table.ownerKind} in ('personal', 'organization')`),
]);

export const repositories = sqliteTable("repository", {
  id: text().primaryKey().notNull(),
  nodeId: text("node_id").notNull().unique(),
  name: text().notNull(),
  fullName: text("full_name").notNull(),
  owner: text().notNull(),
  description: text(),
  visibility: text({ enum: ["public", "private", "internal"] }).notNull(),
  webUrl: text("web_url").notNull(),
  archived: integer({ mode: "boolean" }).notNull(),
  fork: integer({ mode: "boolean" }).notNull(),
  forkParent: text("fork_parent", { mode: "json" }).$type<ForkParent | null>(),
  defaultBranch: text("default_branch").notNull(),
  githubCreatedAt: text("github_created_at").notNull(),
  githubUpdatedAt: text("github_updated_at"),
  githubPushedAt: text("github_pushed_at"),
  localEditedAt: text("local_edited_at"),
  localRevision: integer("local_revision").notNull().default(1),
}, (table) => [
  check("repository_visibility", sql`${table.visibility} in ('public', 'private', 'internal')`),
]);

export const catalogueViews = sqliteTable("catalogue_view", {
  id: text().primaryKey().notNull(),
  name: text().notNull(),
  nameKey: text("name_key").notNull().unique(),
  query: text().notNull(),
});

export const repositoryOrganization = sqliteTable("repository_organization", {
  repositoryId: text("repository_id").primaryKey().notNull().references(() => repositories.id, { onDelete: "cascade" }),
  favorite: integer({ mode: "boolean" }).notNull().default(false),
  personalTags: text("personal_tags", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
}, (table) => [check("repository_favorite", sql`${table.favorite} in (0, 1)`)]);

export const repositoryCredentials = sqliteTable("repository_credential", {
  repositoryId: text("repository_id").notNull().references(() => repositories.id, { onDelete: "cascade" }),
  credentialId: text("credential_id").notNull().references(() => credentials.id, { onDelete: "cascade" }),
  access: text().notNull(),
  checkedAt: text("checked_at").notNull(),
  lastSuccessAt: text("last_success_at"),
  preferred: integer({ mode: "boolean" }).notNull().default(false),
}, (table) => [
  primaryKey({ columns: [table.repositoryId, table.credentialId] }),
  index("repository_credential_reverse").on(table.credentialId),
  uniqueIndex("one_preferred_credential").on(table.repositoryId).where(sql`${table.preferred} = 1`),
]);

export const notes = sqliteTable("repository_note", {
  revision: integer().notNull().default(1),
  id: text().primaryKey().notNull(),
  repositoryId: text("repository_id").notNull().references(() => repositories.id, { onDelete: "cascade" }),
  title: text().notNull(),
  body: text().notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [index("note_repository").on(table.repositoryId)]);

export const profiles = sqliteTable("environment_profile", {
  revision: integer().notNull().default(1),
  id: text().primaryKey().notNull(),
  repositoryId: text("repository_id").notNull().references(() => repositories.id, { onDelete: "cascade" }),
  label: text().notNull(),
}, (table) => [uniqueIndex("unique_profile_label").on(table.repositoryId, table.label)]);

export const setupItems = sqliteTable("setup_item", {
  revision: integer().notNull().default(1),
  id: text().primaryKey().notNull(),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  kind: text({ enum: ["install", "develop", "runtime"] }).notNull(),
  label: text().notNull(),
  value: text().notNull(),
}, (table) => [
  index("setup_items_by_profile").on(table.profileId),
  check("setup_item_kind", sql`${table.kind} in ('install', 'develop', 'runtime')`),
]);

export const variables = sqliteTable("environment_variable", {
  revision: integer().notNull().default(1),
  id: text().primaryKey().notNull(),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  name: text().notNull(),
  example: text().notNull(),
  secretId: text("secret_id").unique().references(() => secrets.id),
}, (table) => [uniqueIndex("unique_environment_name").on(table.profileId, table.name)]);

export const detections = sqliteTable("stack_detection", {
  repositoryId: text("repository_id").primaryKey().notNull().references(() => repositories.id, { onDelete: "cascade" }),
  sourceSha: text("source_sha"),
  version: integer().notNull(),
  status: text().$type<Detection["status"]>().notNull(),
  primary: text("primary_stack").$type<PrimaryStack>().notNull(),
  tags: text({ mode: "json" }).$type<StackTag[]>().notNull(),
  evidence: text({ mode: "json" }).$type<StackEvidence[]>().notNull(),
  checkedAt: text("checked_at").notNull(),
}, (table) => [check("stack_detection_status", sql`${table.status} in ('complete', 'partial', 'empty')`)]);

export const overrides = sqliteTable("stack_override", {
  repositoryId: text("repository_id").primaryKey().notNull().references(() => repositories.id, { onDelete: "cascade" }),
  primary: text("primary_stack").$type<PrimaryStack>(),
  additions: text({ mode: "json" }).$type<StackTag[]>().notNull(),
  suppressions: text({ mode: "json" }).$type<StackTag[]>().notNull(),
});

export const validators = sqliteTable("github_validator", {
  repositoryId: text("repository_id").notNull().references(() => repositories.id, { onDelete: "cascade" }),
  credentialId: text("credential_id").notNull().references(() => credentials.id, { onDelete: "cascade" }),
  credentialRevision: integer("credential_revision").notNull(),
  endpoint: text().notNull(),
  representation: text().notNull(),
  etag: text().notNull(),
  snapshot: text({ mode: "json" }).$type<unknown>().notNull(),
}, (table) => [
  primaryKey({ columns: [table.credentialId, table.credentialRevision, table.endpoint, table.representation, table.repositoryId] }),
  index("validator_repository").on(table.repositoryId),
]);

export const syncRecords = sqliteTable("repository_sync", {
  repositoryId: text("repository_id").primaryKey().notNull().references(() => repositories.id, { onDelete: "cascade" }),
  status: text().$type<SyncStatus>().notNull(),
  message: text().notNull(),
  failureCode: text("failure_code").$type<SyncFailureCode>(),
  retryAt: integer("retry_at"),
  attemptedAt: text("attempted_at").notNull(),
  completedAt: text("completed_at"),
  metadataCheckedAt: text("metadata_checked_at"),
  commitCheckedAt: text("commit_checked_at"),
  commitState: text("commit_state").$type<CommitState>().notNull(),
  commitSha: text("commit_sha"),
  commitSubject: text("commit_subject"),
  commitDate: text("commit_date"),
  commitUrl: text("commit_url"),
  syncedMetadata: text("synced_metadata", { mode: "json" }).$type<RemoteRepository>(),
}, (table) => [
  check("sync_outcome_status", sql`${table.status} in ('complete', 'partial', 'failed', 'deferred')`),
  check("sync_commit_state", sql`${table.commitState} in ('unknown', 'current', 'stale', 'empty')`),
]);

export const bulkResults = sqliteTable("bulk_sync_result", {
  repositoryId: text("repository_id").primaryKey().notNull().references(() => repositories.id, { onDelete: "cascade" }),
  unchanged: integer({ mode: "boolean" }).notNull().default(false),
  position: integer().notNull(),
  status: text().$type<SyncStatus>().notNull(),
  message: text().notNull(),
  failureCode: text("failure_code").$type<SyncFailureCode>(),
  retryAt: integer("retry_at"),
  attemptedAt: text("attempted_at").notNull(),
}, (table) => [check("bulk_outcome_status", sql`${table.status} in ('complete', 'partial', 'failed', 'deferred')`)]);

export const bulkRuns = sqliteTable("bulk_sync_run", {
  id: text().primaryKey().notNull(),
  startedAt: text("started_at"),
  logins: text({ mode: "json" }).$type<string[]>(),
  accountIds: text("account_ids", { mode: "json" }).$type<string[]>(),
  mode: text().$type<BulkMode>().notNull(),
  status: text().$type<BulkStatus>().notNull(),
  phase: text().$type<BulkPhase>().notNull(),
  runnerPid: integer("runner_pid"),
  cancelRequested: integer("cancel_requested", { mode: "boolean" }).notNull().default(false),
  pauseReason: text("pause_reason").$type<BulkPauseReason>(),
});

export const bulkItems = sqliteTable("bulk_sync_item", {
  runId: text("run_id").notNull().references(() => bulkRuns.id, { onDelete: "cascade" }),
  kind: text().$type<BulkItemResult["kind"]>().notNull(),
  targetId: text("target_id").notNull(),
  label: text().notNull(),
  position: integer().notNull(),
  result: text({ mode: "json" }).$type<BulkItemResult>(),
}, (table) => [
  primaryKey({ columns: [table.runId, table.kind, table.targetId] }),
  index("bulk_pending_item").on(table.runId, table.kind, table.position).where(sql`${table.result} is null`),
]);

export const managedBackups = sqliteTable("managed_backup", {
  path: text().primaryKey().notNull(),
  createdAt: text("created_at").notNull(),
  verifiedAt: text("verified_at"),
});
