import { constants, existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, open, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";

function migrationCount(database: Database.Database, folder: string, current: boolean) {
  const expected = readMigrationFiles({ migrationsFolder: folder }).map(migration => migration.folderMillis);
  const table = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get();
  if (!table) throw new Error("The file is missing the Repository Manager migration history.");
  const applied = database.prepare("SELECT created_at FROM __drizzle_migrations ORDER BY created_at").pluck().all();
  if (!applied.length || applied.length > expected.length || applied.some((entry, index) => entry !== expected[index])) {
    throw new Error("The SQLite catalogue uses an unsupported migration history.");
  }
  if (current && applied.length !== expected.length) throw new Error("The SQLite catalogue has migrations remaining.");
  return applied.length;
}

type RestoreStep = "migrations" | "integrity" | "foreignKeys";

function integrity(database: Database.Database, start?: (step: RestoreStep) => void) {
  start?.("integrity");
  if (database.pragma("integrity_check", { simple: true }) !== "ok") {
    throw new Error("SQLite integrity check failed.");
  }
  start?.("foreignKeys");
  const errors = database.pragma("foreign_key_check");
  if (!Array.isArray(errors) || errors.length) throw new Error("SQLite foreign key check failed.");
}

function assertUnused(path: string) {
  if (["", "-wal", "-shm", "-journal"].some(suffix => existsSync(path + suffix))) {
    throw new Error("The destination must be a new SQLite file with no existing sidecars.");
  }
}

function verify(path: string, folder: string, current: boolean) {
  const database = new Database(path, { readonly: true, fileMustExist: true });
  try {
    integrity(database);
    return migrationCount(database, folder, current);
  } finally { database.close(); }
}

export function verifyDatabase(path: string, folder = resolve("drizzle")) {
  return verify(path, folder, true);
}

export function verifyBackup(path: string, folder = resolve("drizzle")) {
  return verify(path, folder, false);
}
export async function backupDatabase(source: string, target: string, folder = resolve("drizzle")) {
  const destination = resolve(target);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  assertUnused(destination);
  const input = new Database(source, { readonly: true, fileMustExist: true });
  let created = false;
  try {
    migrationCount(input, folder, false);
    const handle = await open(destination, "wx", 0o600);
    created = true;
    await handle.close();
    await input.backup(destination);
    const snapshot = new Database(destination, { fileMustExist: true });
    try {
      snapshot.pragma("journal_mode = DELETE");
      integrity(snapshot);
      migrationCount(snapshot, folder, false);
    } finally { snapshot.close(); }
  } catch (error) {
    if (created) await rm(destination, { force: true });
    throw error;
  } finally { input.close(); }
  return destination;
}

// Both the CLI and Recovery run this only on a private, staged copy.
export function migrateRestoredCopy(database: Database.Database, folder = resolve("drizzle"),
  start?: (step: RestoreStep) => void) {
  start?.("migrations");
  database.pragma("foreign_keys = ON");
  migrate(drizzle(database), { migrationsFolder: folder });
  migrationCount(database, folder, true);
  integrity(database, start);
}

export async function restoreDatabase(source: string, target: string, folder = resolve("drizzle")) {
  const destination = resolve(target);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  assertUnused(destination);
  const temporary = await mkdtemp(join(dirname(destination), ".restore-"));
  try {
    const staged = await backupDatabase(source, join(temporary, "catalogue.sqlite3"), folder);
    const database = new Database(staged, { fileMustExist: true });
    try { migrateRestoredCopy(database, folder); }
    finally { database.close(); }
    assertUnused(destination);
    await copyFile(staged, destination, constants.COPYFILE_EXCL);
  } finally { await rm(temporary, { recursive: true, force: true, maxRetries: 3 }); }
  return destination;
}
