import "server-only";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";

export function databasePath(
  env: Record<string, string | undefined> = process.env,
  platform = process.platform,
  home = homedir(),
): string {
  const override = env.REPO_MANAGER_DB_PATH;
  if (override) return resolve(override);

  const defaultDataDir = platform === "win32"
    ? join(home, "AppData", "Local")
    : join(home, ".local", "share");
  const configuredDir = platform === "win32" ? env.LOCALAPPDATA : env.XDG_DATA_HOME;
  const dataDir = configuredDir && isAbsolute(configuredDir) ? configuredDir : defaultDataDir;
  return join(dataDir, "github-repo-manager", "catalogue.sqlite3");
}

export function openDatabase(path: string, migrationsFolder = resolve("drizzle")) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const client = new Database(path);
  try {
    client.pragma("busy_timeout = 5000");
    client.pragma("foreign_keys = ON");
    client.pragma("journal_mode = WAL");
    const orm = drizzle(client, { schema });
    migrate(orm, { migrationsFolder });
    return { client, orm };
  } catch (error) {
    client.close();
    throw error;
  }
}

export type AppDatabase = ReturnType<typeof openDatabase>["orm"];

const state = globalThis as typeof globalThis & {
  repositoryManagerDatabase?: ReturnType<typeof openDatabase>;
};

export function database(): AppDatabase {
  state.repositoryManagerDatabase ??= openDatabase(databasePath());
  return state.repositoryManagerDatabase.orm;
}
