import "server-only";
import { sql } from "drizzle-orm";
import { blob, check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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
  defaultBranch: text("default_branch").notNull(),
  githubCreatedAt: text("github_created_at").notNull(),
  githubUpdatedAt: text("github_updated_at"),
  githubPushedAt: text("github_pushed_at"),
  localEditedAt: text("local_edited_at"),
}, (table) => [
  check("repository_visibility", sql`${table.visibility} in ('public', 'private', 'internal')`),
]);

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
  id: text().primaryKey().notNull(),
  repositoryId: text("repository_id").notNull().references(() => repositories.id, { onDelete: "cascade" }),
  title: text().notNull(),
  body: text().notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [index("note_repository").on(table.repositoryId)]);
