import "server-only";
import { mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { databasePath } from "./path";
import * as schema from "./schema";
import { DatabaseStartupError, databaseStartupError } from "./startup-error";
import { checkCatalogue } from "./health";
import { prepareUpdate, setUpdateNotice } from "./update";

export { databasePath } from "./path";

export function openDatabase(path: string, migrationsFolder = resolve("drizzle"), backupFolder?: string) {
  let client: Database.Database | undefined;
  let migrating = false;
  try {
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const file = statSync(path, { throwIfNoEntry: false });
      if (file && (!file.isFile() || (file.mode & 0o222) === 0)) throw new DatabaseStartupError("path", path);
    }
    client = new Database(path);
    client.pragma("busy_timeout = 5000");
    client.pragma("foreign_keys = ON");
    client.pragma("journal_mode = WAL");
    if (path !== ":memory:") checkCatalogue(client);
    const orm = drizzle(client, { schema });
    // Keep other writers out while checking for data and taking the snapshot.
    // Drizzle starts its own transaction for the migrations.
    const notice = path === ":memory:" ? undefined :
      client.transaction(prepareUpdate).immediate(client, path, migrationsFolder, backupFolder);
    migrating = true;
    migrate(orm, { migrationsFolder });
    if (notice) recordBackup(orm, notice.backup);
    setUpdateNotice(notice);
    return { client, orm };
  } catch (error) {
    client?.close();
    throw databaseStartupError(error, path, migrating);
  }
}

function recordBackup(orm: AppDatabase, path: string) {
  try {
    const now = new Date().toISOString();
    orm.insert(schema.managedBackups).values({ path, createdAt: now, verifiedAt: now })
      .onConflictDoNothing().run();
  } catch {
    // The file stays on disk and the page notice still names it.
  }
}

export type AppDatabase = ReturnType<typeof openDatabase>["orm"];
export type AppTransaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

const state = globalThis as typeof globalThis & {
  repositoryManagerDatabase?: ReturnType<typeof openDatabase>;
  repositoryManagerPausedUpdate?: { detail: string; folder: string };
};

function startDatabase(backupFolder?: string) {
  try {
    state.repositoryManagerDatabase = openDatabase(databasePath(), undefined, backupFolder);
    state.repositoryManagerPausedUpdate = undefined;
  } catch (error) {
    if (error instanceof DatabaseStartupError && error.backupFolder) {
      state.repositoryManagerPausedUpdate = { detail: error.detail, folder: error.backupFolder };
    }
    throw error;
  }
  return state.repositoryManagerDatabase.orm;
}

export function retryUpdate(backupFolder?: string) {
  if (!state.repositoryManagerPausedUpdate || state.repositoryManagerDatabase) return false;
  startDatabase(backupFolder);
  return true;
}

export function database(): AppDatabase {
  // Background requests and Recovery must not implicitly retry a failed update.
  const paused = state.repositoryManagerPausedUpdate;
  if (paused) throw new DatabaseStartupError("backup", databasePath(), paused.detail, paused.folder);
  return state.repositoryManagerDatabase?.orm ?? startDatabase();
}

export function openPageDatabase() {
  try { return { db: database() }; }
  catch (error) {
    if (error instanceof DatabaseStartupError) {
      return { error: { title: error.message, detail: error.detail, path: error.path, backupFolder: error.backupFolder } };
    }
    throw error;
  }
}
