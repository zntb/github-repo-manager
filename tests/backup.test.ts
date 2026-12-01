import { randomBytes } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { backupDatabase, restoreDatabase, verifyDatabase } from "../scripts/sqlite-tools";
import { openDatabase } from "../src/server/db";
import { repositories, secrets, vault } from "../src/server/db/schema";
import { repositoryLocalAction, repositoryNotes } from "../src/server/repository-local";
import { encryptedSecret, readSecret, vaultEnvelope } from "../src/server/vault";
import { unwrapKey, wrapKey } from "../src/server/vault/crypto";

const row = { id: "local", nodeId: "stable", name: "test", fullName: "alpha/test",
  owner: "alpha", visibility: "private" as const, webUrl: "https://github.com/alpha/test",
  archived: false, fork: false, defaultBranch: "main", githubCreatedAt: "2025-01-01" };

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
    repositoryLocalAction(orm, { action: "saveNote", repositoryId: row.id, title: "Backed up", body: note });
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
      const restoredKey = await unwrapKey(passphrase, vaultEnvelope(second.orm)!);
      expect(readSecret(second.orm, restoredKey!, secret.id, secret.binding)).toBe("backup fixture secret");
    } finally { second.client.close(); }
  } finally { client.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
});

test("restores and upgrades a backup created with an earlier migration set", async () => {
  const dir = await mkdtemp(join(tmpdir(), "repo-manager-legacy-"));
  try {
    const legacy = join(dir, "legacy-migrations");
    await mkdir(join(legacy, "meta"), { recursive: true });
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    await writeFile(join(legacy, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }));
    await copyFile("drizzle/0000_foundation.sql", join(legacy, "0000_foundation.sql"));
    const source = join(dir, "earlier.sqlite3");
    const database = openDatabase(source, legacy);
    try { database.orm.insert(repositories).values(row).run(); }
    finally { database.client.close(); }
    const backup = await backupDatabase(source, join(dir, "backup.sqlite3"));
    const upgraded = await restoreDatabase(backup, join(dir, "new", "catalogue.sqlite3"));
    expect(verifyDatabase(upgraded)).toBe(journal.entries.length);
    const second = openDatabase(upgraded);
    try {
      expect(second.orm.select().from(repositories).get()?.fullName).toBe(row.fullName);
      expect(repositoryNotes(row.id, second.orm)).toEqual([]);
    } finally { second.client.close(); }
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
});
