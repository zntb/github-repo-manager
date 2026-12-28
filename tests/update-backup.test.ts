import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import Database from "better-sqlite3";
import { restoreDatabase, verifyBackup } from "../scripts/sqlite-tools";
import { openDatabase } from "../src/server/db";
import { repositories, vault } from "../src/server/db/schema";
import { updateNotice } from "../src/server/db/update";
import { repositoryLocalAction, repositoryNotes } from "../src/server/repository-local";
import { vaultEnvelope } from "../src/server/vault";
import { unwrapKey, wrapKey } from "../src/server/vault/crypto";
import { makeHistoricalMigrations } from "./support/migrations";

test("a fresh catalogue file gets no backup notice", async () => {
  const directory = await mkdtemp(join(tmpdir(), "repo-manager-update-"));
  const path = join(directory, "catalogue.sqlite3");
  try {
    const { client } = openDatabase(path);
    client.close();
    expect(updateNotice()).toBeUndefined();
    expect(existsSync(`${path}.backups`)).toBe(false);
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
});

async function historicalCatalogue() {
  const directory = await mkdtemp(join(tmpdir(), "repo-manager-upgrade-"));
  const path = join(directory, "old catalogue.sqlite3");
  const folder = join(directory, "migrations");
  await makeHistoricalMigrations(folder, 15);
  return { directory, path, old: openDatabase(path, folder) };
}

test("an empty historical catalogue upgrades without writing a snapshot", async () => {
  const { directory, path, old } = await historicalCatalogue();
  old.client.close();
  try {
    openDatabase(path).client.close();
    expect(existsSync(`${path}.backups`)).toBe(false);
    expect(updateNotice()).toBeUndefined();
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
});

test("a vault alone requires a verified snapshot and a failed write leaves the old schema retryable", async () => {
  const { directory, path, old } = await historicalCatalogue();
  const key = randomBytes(32);
  const passphrase = "vault only backup fixture";
  const blocked = `${path}.backups`;
  try {
    old.orm.insert(vault).values({ id: 1, ...await wrapKey(passphrase, key) }).run();
    old.client.close();
    await writeFile(blocked, "occupied");
    expect(() => openDatabase(path)).toThrow("Catalogue update paused");
    expect(verifyBackup(path)).toBe(15);
    expect(await readFile(blocked, "utf8")).toBe("occupied");
    await rm(blocked);
    openDatabase(path).client.close();
    const snapshot = updateNotice()!.backup;
    expect(verifyBackup(snapshot)).toBe(15);
    const restored = await restoreDatabase(snapshot, join(directory, "restored.sqlite3"));
    const copy = openDatabase(restored);
    try {
      expect(await unwrapKey(passphrase, vaultEnvelope(copy.orm)!)).toEqual(key);
    } finally { copy.client.close(); }
    openDatabase(path).client.close();
    expect(await readdir(blocked)).toHaveLength(1);
  } finally {
    if (old.client.open) old.client.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}, 20_000);

test("a reader holding an earlier WAL snapshot does not exclude recent committed notes from the backup", async () => {
  const { directory, path, old } = await historicalCatalogue();
  const reader = new Database(path, { readonly: true });
  try {
    old.client.pragma("wal_autocheckpoint = 0");
    old.orm.insert(repositories).values({ id: "local", nodeId: "test", owner: "alpha", name: "test",
      fullName: "alpha/test", webUrl: "https://github.com/alpha/test", visibility: "private",
      archived: false, fork: false, defaultBranch: "main", githubCreatedAt: "2025-01-01" }).run();
    reader.exec("BEGIN");
    reader.prepare("SELECT * FROM repository_note").all();
    const body = "Recent committed note still in the WAL";
    repositoryLocalAction(old.orm, { action: "saveNote", repositoryId: "local", title: "Recent", body });
    expect((await readFile(path)).includes(body)).toBe(false);
    expect((await readFile(path + "-wal")).includes(body)).toBe(true);
    openDatabase(path).client.close();
    const snapshot = updateNotice()!.backup;
    expect(verifyBackup(snapshot)).toBe(15);
    const restored = await restoreDatabase(snapshot, join(directory, "restored.sqlite3"));
    const copy = openDatabase(restored);
    try { expect(repositoryNotes("local", copy.orm)[0].body).toBe(body); }
    finally { copy.client.close(); }
  } finally {
    reader.close();
    old.client.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}, 15_000);

test("failed foreign key verification stops the upgrade and discards the invalid copy", async () => {
  const { directory, path, old } = await historicalCatalogue();
  try {
    old.client.pragma("foreign_keys = OFF");
    old.client.exec(`INSERT INTO repository_credential (repository_id, credential_id, access, checked_at)
      VALUES ('missing', 'missing', 'unknown', '2026-01-01')`);
    old.client.close();
    expect(() => openDatabase(path)).toThrow("Catalogue update paused");
    expect(await readdir(`${path}.backups`)).toEqual([]);
    const check = new Database(path, { readonly: true });
    try {
      expect(check.prepare("SELECT COUNT(*) FROM __drizzle_migrations").pluck().get()).toBe(15);
      expect(check.pragma("table_info(bulk_sync_run)")).not.toContainEqual(expect.objectContaining({ name: "account_ids" }));
    } finally { check.close(); }
  } finally {
    if (old.client.open) old.client.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}, 15_000);
