import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { backupDatabase, restoreDatabase, verifyBackup, verifyDatabase } from "../scripts/sqlite-tools";
import { openDatabase } from "../src/server/db";
import { backupStatus, createCatalogueBackup, verifyCatalogueBackup } from "../src/server/db/backup";
import { tryRestore } from "../src/server/db/try-restore";
import { managedBackups, repositories, secrets, vault } from "../src/server/db/schema";
import { repositoryLocalAction, repositoryNotes } from "../src/server/repository-local";
import { encryptedSecret, readSecret, vaultEnvelope } from "../src/server/vault";
import { unwrapKey, wrapKey } from "../src/server/vault/crypto";
import { makeHistoricalMigrations } from "./support/migrations";

const row = { id: "local", nodeId: "stable", name: "test", fullName: "alpha/test",
  owner: "alpha", visibility: "private" as const, webUrl: "https://github.com/alpha/test",
  archived: false, fork: false, defaultBranch: "main", githubCreatedAt: "2025-01-01" };

// SQLite backup and vault key derivation can take longer on shared CI runners.
test("backs up committed WAL data and restores notes and encrypted records in a clean file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "repo-manager-backup-"));
  const source = join(dir, "writer.sqlite3");
  const backup = join(dir, "backup.sqlite3");
  const restored = join(dir, "restored.sqlite3");
  const { client, orm } = openDatabase(source);
  try {
    client.pragma("wal_autocheckpoint = 0");
    const key = randomBytes(32);
    const passphrase = "backup fixture passphrase";
    orm.insert(vault).values({ id: 1, ...await wrapKey(passphrase, key) }).run();
    orm.insert(repositories).values(row).run();
    const note = "Only in committed WAL before backup";
    const submission = { action: "saveNote", repositoryId: row.id, title: "Backed up", body: note, operationId: randomUUID() };
    const saved = repositoryLocalAction(orm, submission);
    const secret = encryptedSecret(key, "fixture:setup:actual", "backup fixture secret");
    orm.insert(secrets).values(secret).run();
    expect((await readFile(source)).includes(note)).toBe(false);
    expect((await readFile(source + "-wal")).includes(note)).toBe(true);
    await backupDatabase(source, backup);
    await restoreDatabase(backup, restored);
    expect(verifyDatabase(restored)).toBeGreaterThan(0);
    await expect(restoreDatabase(backup, restored)).rejects.toThrow(/new SQLite file/);
    const second = openDatabase(restored);
    try {
      expect(repositoryNotes(row.id, second.orm)[0].body).toBe(note);
      expect(repositoryLocalAction(second.orm, submission)).toEqual(saved);
      expect(repositoryNotes(row.id, second.orm)).toHaveLength(1);
      const restoredKey = await unwrapKey(passphrase, vaultEnvelope(second.orm)!);
      expect(readSecret(second.orm, restoredKey!, secret.id, secret.binding)).toBe("backup fixture secret");
    } finally { second.client.close(); }
  } finally { client.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
}, 15_000);

test("keeps five catalog backup files and removes the older copies", async () => {
  const dir = await mkdtemp(join(tmpdir(), "repo-manager-retention-"));
  const source = join(dir, "catalogue.sqlite3");
  const { client, orm } = openDatabase(source);
  try {
    orm.insert(repositories).values(row).run();
    const [oldest] = (await createCatalogueBackup(orm, source)).backups;
    for (let index = 1; index < 7; index++) await createCatalogueBackup(orm, source);
    expect(() => verifyCatalogueBackup(orm, source, oldest.id)).toThrow(/no longer listed/);
    await expect(tryRestore(orm, source, oldest.id)).rejects.toThrow(/no longer listed/);
    const records = orm.select().from(managedBackups).all();
    expect(records).toHaveLength(5);
    expect((await readdir(`${source}.backups`)).sort()).toEqual(records.map(record => record.path.split(/[\\/]/).at(-1)).sort());
  } finally { client.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
}, 15_000);

test("selects only managed copies, isolates failed verification and rehearses without writing to the catalogue", async () => {
  const dir = await mkdtemp(join(tmpdir(), "repo-manager-rehearsal-"));
  const source = join(dir, "catalogue.sqlite3");
  const { client, orm } = openDatabase(source);
  try {
    orm.insert(repositories).values(row).run();
    const [older] = (await createCatalogueBackup(orm, source)).backups;
    const saved = await readFile(older.path);
    repositoryLocalAction(orm, { action: "saveNote", repositoryId: row.id, title: "Active note", body: "Newer" });
    const [latest] = (await createCatalogueBackup(orm, source)).backups;
    orm.insert(managedBackups).values({ path: source, createdAt: new Date().toISOString() }).run();
    expect(backupStatus(orm, source).backups).toEqual([latest, older]);
    expect(older).toMatchObject({ availability: "available", size: saved.length, createdAt: expect.any(String) });
    for (const id of [undefined, source, latest.path, "../other", "0".repeat(64)]) {
      expect(() => verifyCatalogueBackup(orm, source, id)).toThrow();
      await expect(tryRestore(orm, source, id)).rejects.toThrow();
    }
    await writeFile(latest.path, "corrupt");
    const failed = verifyCatalogueBackup(orm, source, latest.id);
    expect(failed.backups[0].verifiedAt).toBeNull();
    expect(failed.backups[1]).toEqual(older);
    const verified = verifyCatalogueBackup(orm, source, older.id);
    expect(verified.backups[1].verifiedAt).not.toBe(older.verifiedAt);
    expect(verified.backups[0].verifiedAt).toBeNull();
    const changes = () => client.prepare("SELECT total_changes()").pluck().get();
    const previous = changes();
    expect(await tryRestore(orm, source, latest.id)).toEqual({ failed: "copy", counts: [] });
    const report = await tryRestore(orm, source, older.id);
    expect(report.failed).toBeUndefined();
    expect(report.vault).toBe("absent");
    expect(report.counts).toContainEqual({ label: "Notes", before: 0, after: 0 });
    expect(repositoryNotes(row.id, orm)[0].title).toBe("Active note");
    expect(changes()).toBe(previous);
    expect((await readFile(older.path)).equals(saved)).toBe(true);
    await rm(latest.path);
    expect(backupStatus(orm, source).backups[0]).toMatchObject({ availability: "missing", size: null });
    await expect(tryRestore(orm, source, latest.id)).rejects.toThrow(/unavailable/);
  } finally { client.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
}, 15_000);

test("rehearses an upgrade snapshot from before notes existed without upgrading the original file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "repo-manager-old-backup-"));
  const source = join(dir, "catalogue.sqlite3");
  try {
    const legacy = join(dir, "migrations");
    await makeHistoricalMigrations(legacy, 1);
    const old = openDatabase(source, legacy);
    try { old.client.exec("INSERT INTO github_account (id, node_id, login) VALUES ('fixture', 'node', 'alpha')"); }
    finally { old.client.close(); }
    const { client, orm } = openDatabase(source);
    try {
      const [copy] = backupStatus(orm, source).backups;
      const report = await tryRestore(orm, source, copy.id);
      expect(report.failed).toBeUndefined();
      expect(report.counts).toContainEqual({ label: "Accounts", before: 1, after: 1 });
      expect(report.counts).toContainEqual({ label: "Notes", before: 0, after: 0 });
      expect(verifyBackup(copy.path)).toBe(1);
    } finally { client.close(); }
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
}, 15_000);

test("restores and upgrades a backup created with an earlier migration set", async () => {
  const dir = await mkdtemp(join(tmpdir(), "repo-manager-legacy-"));
  try {
    const legacy = join(dir, "legacy-migrations");
    const expectedMigrations = await makeHistoricalMigrations(legacy, 1);
    const source = join(dir, "earlier.sqlite3");
    const database = openDatabase(source, legacy);
    try {
      database.client.exec(`
        INSERT INTO repository (id, node_id, name, full_name, owner, visibility, web_url, archived, fork, default_branch, github_created_at)
        VALUES ('local', 'stable', 'test', 'alpha/test', 'alpha', 'private', 'https://github.com/alpha/test', 0, 0, 'main', '2025-01-01');
      `);
    } finally { database.client.close(); }
    const backup = await backupDatabase(source, join(dir, "backup.sqlite3"));
    expect(verifyBackup(backup)).toBe(1);
    expect(() => verifyDatabase(backup)).toThrow("migrations remaining");
    const upgraded = await restoreDatabase(backup, join(dir, "new", "catalogue.sqlite3"));
    expect(verifyDatabase(upgraded)).toBe(expectedMigrations);
    const second = openDatabase(upgraded);
    try {
      expect(second.orm.select().from(repositories).get()?.fullName).toBe(row.fullName);
      expect(repositoryNotes(row.id, second.orm)).toEqual([]);
    } finally { second.client.close(); }
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
});
