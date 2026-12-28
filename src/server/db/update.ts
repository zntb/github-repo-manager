import "server-only";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type Database from "better-sqlite3";
import { DatabaseStartupError } from "./startup-error";

export interface UpdateNotice {
  migrations: number;
  backup: string;
}

const state = globalThis as typeof globalThis & { repositoryManagerUpdateNotice?: UpdateNotice };

/** The result of the last startup update, or undefined when no migration ran. */
export function updateNotice() {
  return state.repositoryManagerUpdateNotice;
}

export function setUpdateNotice(notice: UpdateNotice | undefined) {
  state.repositoryManagerUpdateNotice = notice;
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
  const tables = client.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
    AND name NOT GLOB 'sqlite_*' AND name <> '__drizzle_migrations'`).pluck().all() as string[];
  return tables.some(name => client.prepare(`SELECT 1 FROM "${name.replaceAll('"', '""')}" LIMIT 1`).get());
}

export function prepareUpdate(client: Database.Database, source: string, migrationsFolder: string,
  directory = `${resolve(source)}.backups`): UpdateNotice | undefined {
  const migrations = pendingMigrations(client, migrationsFolder);
  if (!migrations || !hasCatalogueData(client)) return;
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const backup = join(directory, `catalogue-${stamp}-${randomUUID()}-before-update.sqlite3`);
  const result = spawnSync(process.execPath, [resolve("scripts/update-snapshot.mjs"), source, backup, migrationsFolder],
    { windowsHide: true, encoding: "utf8" });
  if (result.status === 0 && result.stdout === "verified") return { migrations, backup };
  const detail = result.stdout === "full" ? "The backup drive is full. Free up space or choose another folder."
    : result.stdout === "folder" ? "The backup folder is unavailable. Check that it is writable or choose another folder."
    : result.stdout === "verification" ? "SQLite could not verify the backup or migration history. Keep the original file and review your recovery options."
    : undefined;
  throw new DatabaseStartupError("backup", source, detail, directory);
}
