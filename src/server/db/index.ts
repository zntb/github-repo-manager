import "server-only";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { databasePath } from "./path";
import * as schema from "./schema";

export { databasePath } from "./path";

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
export type AppTransaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

const state = globalThis as typeof globalThis & {
  repositoryManagerDatabase?: ReturnType<typeof openDatabase>;
};

export function database(): AppDatabase {
  state.repositoryManagerDatabase ??= openDatabase(databasePath());
  return state.repositoryManagerDatabase.orm;
}
