import "server-only";
import { constants, copyFileSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type Database from "better-sqlite3";
import { verifyBackup } from "../../../scripts/sqlite-tools";

export interface UpdateNotice {
  migrations: number;
  backup?: string;
  error?: string;
  recorded?: boolean;
}

const state = globalThis as typeof globalThis & { repositoryManagerUpdateNotice?: UpdateNotice };

/** The result of the last startup update, or undefined when no migration ran. */
export function updateNotice() {
  return state.repositoryManagerUpdateNotice;
}

export function markUpdateRecorded() {
  if (state.repositoryManagerUpdateNotice) state.repositoryManagerUpdateNotice.recorded = true;
}

function lastApplied(client: Database.Database) {
  const table = client.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get();
  if (!table) return 0;
  const applied = client.prepare("SELECT created_at FROM __drizzle_migrations ORDER BY created_at").pluck().all() as number[];
  return applied.at(-1) ?? 0;
}

export function pendingMigrations(client: Database.Database, migrationsFolder: string) {
  const applied = lastApplied(client);
  return readMigrationFiles({ migrationsFolder }).filter(migration => migration.folderMillis > applied).length;
}

function hasCatalogueData(client: Database.Database) {
  const table = client.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'repository'").get();
  return Boolean(table) && Boolean(client.prepare("SELECT 1 FROM repository LIMIT 1").get());
}

function copyBackup(client: Database.Database, source: string, migrationsFolder: string) {
  const directory = `${resolve(source)}.backups`;
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const destination = join(directory, `catalogue-${stamp}-before-update.sqlite3`);
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    client.pragma("wal_checkpoint(TRUNCATE)");
    copyFileSync(source, destination, constants.COPYFILE_EXCL);
    verifyBackup(destination, migrationsFolder);
    return { path: destination };
  } catch (error) {
    rmSync(destination, { force: true });
    return { error: error instanceof Error ? error.message : "The backup copy failed." };
  }
}

/**
 * Copy a populated catalogue before an update applies migrations.
 * The copy is verified first, and its result is kept for the page notice.
 */
export function prepareUpdate(client: Database.Database, source: string, migrationsFolder: string) {
  const migrations = pendingMigrations(client, migrationsFolder);
  if (!migrations || !hasCatalogueData(client)) return;
  const result = copyBackup(client, source, migrationsFolder);
  state.repositoryManagerUpdateNotice = "path" in result
    ? { migrations, backup: result.path }
    : { migrations, error: result.error };
}
