import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { databasePath, openDatabase } from "../src/server/db";
import { accounts, bulkResults, repositories, repositoryCredentials, syncRecords } from "../src/server/db/schema";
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
});

test("upgrades existing review and vault deferrals to structured failure codes", async () => {
  const directory = mkdtempSync(join(tmpdir(), "repo-manager-sync-migration-"));
  const path = join(directory, "fixture.sqlite3");
  const historical = join(directory, "migrations");
  try {
    await makeHistoricalMigrations(historical, 7);
    const old = openDatabase(path, historical);
    try {
      old.orm.insert(repositories).values({
        id: "local", nodeId: "stable", name: "test", fullName: "alpha/test", owner: "alpha",
        visibility: "private", webUrl: "https://github.com/alpha/test", archived: false, fork: false,
        defaultBranch: "main", githubCreatedAt: "2025-01-01",
      }).run();
      old.client.exec(`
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
});
