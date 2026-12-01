import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { databasePath, openDatabase } from "../src/server/db";
import { accounts, repositoryCredentials } from "../src/server/db/schema";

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
