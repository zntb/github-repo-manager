import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { databasePath, openDatabase } from "../src/server/db";
import { accounts, bulkResults, repositoryCredentials, syncRecords } from "../src/server/db/schema";
import { databaseStartupError } from "../src/server/db/startup-error";
import { makeHistoricalMigrations } from "./support/migrations";

test("migrations are repeatable and the file uses WAL and enforced relations", () => {
  const directory = mkdtempSync(join(tmpdir(), "repo-manager-vitest-"));
  const path = join(directory, "fixture.sqlite3");
  let migrationCount: unknown;
  try {
    {
      const { client, orm } = openDatabase(path);
      try {
        expect(client.pragma("journal_mode", { simple: true })).toBe("wal");
        expect(client.pragma("foreign_keys", { simple: true })).toBe(1);
        expect(client.pragma("busy_timeout", { simple: true })).toBe(5000);
        migrationCount = client.prepare("SELECT COUNT(*) FROM __drizzle_migrations").pluck().get();
        expect(migrationCount).toBeGreaterThan(0);
        orm.insert(accounts).values({ id: "local", nodeId: "stable", login: "fixture" }).run();
        expect(() => orm.insert(accounts).values({ id: "second", nodeId: "stable", login: "fixture" }).run())
          .toThrow(/unique constraint/i);
        expect(() => orm.insert(repositoryCredentials).values({
          repositoryId: "missing", credentialId: "missing", access: "unknown", checkedAt: "2026-12-01",
        }).run()).toThrow(/foreign key constraint/i);
      } finally {
        client.close();
      }
    }

    const { client, orm } = openDatabase(path);
    try {
      expect(orm.select({ login: accounts.login }).from(accounts).all()).toEqual([{ login: "fixture" }]);
      expect(client.prepare("SELECT COUNT(*) FROM __drizzle_migrations").pluck().get()).toBe(migrationCount);
    } finally {
      client.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the database override and platform defaults resolve deterministically", () => {
  const home = join(tmpdir(), "fixture-home");
  const override = join(home, "test.sqlite3");
  expect(databasePath({ REPO_MANAGER_DB_PATH: override }, "linux", home)).toBe(override);
  expect(databasePath({}, "win32", home)).toBe(join(home, "AppData", "Local", "github-repo-manager", "catalogue.sqlite3"));
  expect(databasePath({ XDG_DATA_HOME: "relative" }, "linux", home))
    .toBe(join(home, ".local", "share", "github-repo-manager", "catalogue.sqlite3"));
  const spaced = join(home, "OneDrive - Contoso", "My Data Set");
  expect(databasePath({ REPO_MANAGER_DB_PATH: join(spaced, "catalogue file.sqlite3") }, "win32", home))
    .toBe(join(spaced, "catalogue file.sqlite3"));
  expect(databasePath({ LOCALAPPDATA: spaced }, "win32", home))
    .toBe(join(spaced, "github-repo-manager", "catalogue.sqlite3"));
  expect(databasePath({ XDG_DATA_HOME: spaced }, "linux", home))
    .toBe(join(spaced, "github-repo-manager", "catalogue.sqlite3"));
});

test("a catalogue in a folder with a space and an OneDrive name opens and keeps data", () => {
  const directory = mkdtempSync(join(tmpdir(), "repo-manager-spaced-"));
  const spaced = join(directory, "OneDrive - Contoso", "My Catalogue");
  mkdirSync(spaced, { recursive: true });
  const path = join(spaced, "catalogue file.sqlite3");
  try {
    const first = openDatabase(path);
    first.orm.insert(accounts).values({ id: "spaced-account", nodeId: "node-spaced", login: "spaced" }).run();
    first.client.close();
    const second = openDatabase(path);
    try {
      expect(second.orm.select({ login: accounts.login }).from(accounts).all()).toEqual([{ login: "spaced" }]);
    } finally { second.client.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("upgrades existing review and vault deferrals to structured failure codes", async () => {
  const directory = mkdtempSync(join(tmpdir(), "repo-manager-sync-migration-"));
  const path = join(directory, "fixture.sqlite3");
  const historical = join(directory, "migrations");
  try {
    await makeHistoricalMigrations(historical, 7);
    const old = openDatabase(path, historical);
    try {
      old.client.exec(`
        INSERT INTO repository (id, node_id, name, full_name, owner, visibility, web_url, archived, fork, default_branch, github_created_at)
        VALUES ('local', 'stable', 'test', 'alpha/test', 'alpha', 'private', 'https://github.com/alpha/test', 0, 0, 'main', '2025-01-01');
        INSERT INTO repository_sync (repository_id, status, message, attempted_at, completed_at, commit_state)
        VALUES ('local', 'failed', 'Review needed. GitHub could not confirm access or availability with any linked credential.',
          '2026-12-01T10:00:00Z', '2026-11-30T10:00:00Z', 'stale');
        INSERT INTO bulk_sync_result (repository_id, position, status, message, attempted_at)
        VALUES ('local', 0, 'deferred', 'Unlock the vault and try again.', '2026-12-01T11:00:00Z');
      `);
    } finally { old.client.close(); }
    const current = openDatabase(path);
    try {
      expect(current.orm.select().from(syncRecords).get()).toMatchObject({
        status: "failed", failureCode: "access-review", completedAt: "2026-11-30T10:00:00Z",
      });
      expect(current.orm.select().from(bulkResults).get()).toMatchObject({
        status: "deferred", failureCode: "vault-locked", retryAt: null,
      });
    } finally { current.client.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
}, 15_000);

test("upgrades bulk sync modes and keeps existing run items", async () => {
  const directory = mkdtempSync(join(tmpdir(), "repo-manager-bulk-migration-"));
  const path = join(directory, "fixture.sqlite3");
  const historical = join(directory, "migrations");
  try {
    await makeHistoricalMigrations(historical, 14);
    const old = openDatabase(path, historical);
    try {
      old.client.exec(`
        INSERT INTO bulk_sync_run (id, mode, status, phase)
        VALUES ('run', 'connections', 'cancelled', 'repositories');
        INSERT INTO repository (id, node_id, name, full_name, owner, visibility, web_url, archived, fork, default_branch, github_created_at)
        VALUES ('local', 'stable', 'test', 'alpha/test', 'alpha', 'private', 'https://github.com/alpha/test', 0, 0, 'main', '2025-01-01');
        INSERT INTO bulk_sync_result (repository_id, position, status, message, attempted_at)
        VALUES ('local', 0, 'complete', 'No changes since the last sync.', '2026-12-01T11:00:00Z');
        INSERT INTO bulk_sync_item (run_id, kind, target_id, label, position)
        VALUES ('run', 'repository', 'local', 'alpha/test', 0);
      `);
    } finally { old.client.close(); }
    const current = openDatabase(path);
    try {
      expect(current.client.prepare("SELECT sql FROM sqlite_master WHERE name = 'bulk_sync_run'").pluck().get())
        .toContain("'connections-full'");
      expect(current.client.prepare("SELECT mode FROM bulk_sync_run WHERE id = 'run'").pluck().get()).toBe("connections");
      expect(current.client.prepare("SELECT started_at, logins FROM bulk_sync_run").get()).toEqual({ started_at: null, logins: null });
      expect(current.orm.select().from(bulkResults).get()?.unchanged).toBe(true);
      expect(current.client.prepare("SELECT target_id FROM bulk_sync_item WHERE run_id = 'run'").pluck().get()).toBe("local");
      current.client.exec("DELETE FROM bulk_sync_run WHERE id = 'run'");
      expect(() => current.client.exec(`
        INSERT INTO bulk_sync_run (id, mode, status, phase)
        VALUES ('full', 'connections-full', 'running', 'discovery');
      `)).not.toThrow();
    } finally { current.client.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("rolls back a failed migration and retains the existing catalogue", async () => {
  const directory = mkdtempSync(join(tmpdir(), "repo-manager-migration-failure-"));
  const path = join(directory, "fixture.sqlite3");
  try {
    const historical = join(directory, "historical");
    const broken = join(directory, "broken");
    await makeHistoricalMigrations(historical, 9);
    await makeHistoricalMigrations(broken, 10);
    writeFileSync(join(broken, "0009_backup_status.sql"),
      "CREATE TABLE partial_migration (id INTEGER);\n--> statement-breakpoint\nINSERT INTO missing_table VALUES (1);");
    const original = openDatabase(path, historical);
    try { original.orm.insert(accounts).values({ id: "local", nodeId: "stable", login: "fixture" }).run(); }
    finally { original.client.close(); }
    expect(() => openDatabase(path, broken)).toThrow("Catalogue migration could not finish");
    const repaired = openDatabase(path);
    try {
      expect(repaired.orm.select().from(accounts).get()?.login).toBe("fixture");
      expect(repaired.client.prepare("SELECT name FROM sqlite_master WHERE name = 'partial_migration'").get()).toBeUndefined();
    } finally { repaired.client.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
}, 15_000);

test("reports a wrapped SQLite lock as an actionable startup issue", () => {
  const cause = Object.assign(new Error("Internal lock detail"), { code: "SQLITE_BUSY" });
  const error = databaseStartupError(new Error("Migration query failed", { cause }), "catalogue.sqlite3", true);
  expect(error).toMatchObject({ issue: "locked", message: "Catalogue database is locked" });
  expect(error.detail).toContain("Close other Repository Manager instances");
});
