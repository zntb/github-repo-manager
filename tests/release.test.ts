import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { verifyDatabase } from "../scripts/sqlite-tools";
import { openDatabase } from "../src/server/db";
import { managedBackups, repositories, vault } from "../src/server/db/schema";
import { updateNotice } from "../src/server/db/update";
import { repositoryLocalAction, repositoryNotes } from "../src/server/repository-local";
import { actualEnvironmentValue, repositorySetup, setupAction } from "../src/server/setup";
import { vaultEnvelope } from "../src/server/vault";
import { unwrapKey, wrapKey } from "../src/server/vault/crypto";
import { makeHistoricalMigrations } from "./support/migrations";

test("the release upgrades a populated catalogue while keeping notes and vault ciphertext readable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "repo-manager-release-"));
  const database = join(directory, "catalogue.sqlite3");
  const history = join(directory, "historical-migrations");
  const repositoryId = "release";
  const passphrase = "fixture for release upgrade";
  try {
    const historicalCount = 14;
    const expectedMigrations = await makeHistoricalMigrations(history, historicalCount);
    const legacy = openDatabase(database, history);
    const key = randomBytes(32);
    try {
      legacy.orm.insert(vault).values({ id: 1, ...await wrapKey(passphrase, key) }).run();
      legacy.orm.insert(repositories).values({ id: repositoryId, nodeId: "release-stable", name: "release", fullName: "alpha/release",
        owner: "alpha", visibility: "private", webUrl: "https://github.com/alpha/release",
        archived: false, fork: false, defaultBranch: "main", githubCreatedAt: "2025-01-01" }).run();
      repositoryLocalAction(legacy.orm, { action: "saveNote", repositoryId, title: "Existing note", body: "Retain this." });
      setupAction(legacy.orm, { action: "saveProfile", repositoryId, label: "Development" }, key);
      const profileId = repositorySetup(repositoryId, legacy.orm)[0].id;
      setupAction(legacy.orm, { action: "saveVariable", repositoryId, profileId, name: "API_KEY", example: "" }, key);
      const variableId = repositorySetup(repositoryId, legacy.orm)[0].variables[0].id;
      setupAction(legacy.orm, { action: "saveActual", repositoryId, profileId, variableId, actual: "fixture actual value" }, key);
    } finally { key.fill(0); legacy.client.close(); }

    const current = openDatabase(database);
    try {
      expect(verifyDatabase(database)).toBe(expectedMigrations);
      const notice = updateNotice();
      expect(notice?.migrations).toBe(expectedMigrations - historicalCount);
      expect(notice?.backup && existsSync(notice.backup)).toBe(true);
      expect(current.orm.select().from(managedBackups).all())
        .toContainEqual(expect.objectContaining({ path: notice?.backup }));
      expect(current.orm.select().from(repositories).get()?.nodeId).toBe("release-stable");
      expect(repositoryNotes(repositoryId, current.orm)[0].title).toBe("Existing note");
      const [profile] = repositorySetup(repositoryId, current.orm);
      const currentKey = await unwrapKey(passphrase, vaultEnvelope(current.orm)!);
      expect(actualEnvironmentValue(current.orm, {
        repositoryId, profileId: profile.id, variableId: profile.variables[0].id,
      }, currentKey!)).toBe("fixture actual value");
      currentKey?.fill(0);
    } finally { current.client.close(); }
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
});
