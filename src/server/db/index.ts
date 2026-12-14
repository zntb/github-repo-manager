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
import { markUpdateRecorded, prepareUpdate, updateNotice } from "./update";

export { databasePath } from "./path";

export function openDatabase(path: string, migrationsFolder = resolve("drizzle")) {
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
    client.exec("BEGIN IMMEDIATE; ROLLBACK;");
    const orm = drizzle(client, { schema });
    if (path !== ":memory:") prepareUpdate(client, path, migrationsFolder);
    migrating = true;
    migrate(orm, { migrationsFolder });
    recordBackup(orm);
    return { client, orm };
  } catch (error) {
    client?.close();
    throw databaseStartupError(error, path, migrating);
  }
}

function recordBackup(orm: AppDatabase) {
  const notice = updateNotice();
  if (!notice?.backup || notice.recorded) return;
  try {
    const now = new Date().toISOString();
    orm.insert(schema.managedBackups).values({ path: notice.backup, createdAt: now, verifiedAt: now })
      .onConflictDoNothing().run();
    markUpdateRecorded();
  } catch {
    // The file stays on disk and the page notice still names it.
  }
}

export type AppDatabase = ReturnType<typeof openDatabase>["orm"];
export type AppTransaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

const state = globalThis as typeof globalThis & {
  repositoryManagerDatabase?: ReturnType<typeof openDatabase>;
};

export function database(): AppDatabase {
  state.repositoryManagerDatabase ??= openDatabase(databasePath());
  return state.repositoryManagerDatabase.orm;
}

export function openPageDatabase() {
  try { return { db: database() }; }
  catch (error) {
    if (error instanceof DatabaseStartupError) {
      return { error: { title: error.message, detail: error.detail, path: error.path } };
    }
    throw error;
  }
}
