import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { verifyDatabase } from "../scripts/sqlite-tools";
import { openDatabase } from "../src/server/db";
import { credentials, managedBackups, repositories, secrets, vault } from "../src/server/db/schema";
import { updateNotice } from "../src/server/db/update";
import { repositoryNotes } from "../src/server/repository-local";
import { actualEnvironmentValue, repositorySetup } from "../src/server/setup";
import { encryptedSecret, readSecret, vaultEnvelope } from "../src/server/vault";
import { seedNote, seedRepository } from "../e2e/data";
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
      // Seed the historical schema without relying on newer revision columns.
      seedRepository(database, { id: repositoryId, name: "release" });
      seedNote(database, { repositoryId, title: "Existing note", body: "Retain this." });
      legacy.orm.insert(secrets).values(encryptedSecret(key, "environment:var:actual", "fixture actual value", "secret")).run();
      legacy.orm.insert(secrets).values(encryptedSecret(key, "credential:one:token", "fixture credential", "token")).run();
      legacy.client.exec(`
        INSERT INTO github_account (id, node_id, login) VALUES ('user', 'node', 'alpha');
        INSERT INTO github_credential (id, account_id, label, owner_kind, resource_owner, secret_id, validation, validated_at)
        VALUES ('one', 'user', 'Personal', 'personal', 'alpha', 'token', 'observed', '2026-01-01');
        INSERT INTO environment_profile (id, repository_id, label) VALUES ('profile', 'release', 'Development');
        INSERT INTO setup_item (id, profile_id, kind, label, value) VALUES ('item', 'profile', 'runtime', 'Node', '24');
        INSERT INTO environment_variable (id, profile_id, name, example, secret_id) VALUES ('var', 'profile', 'API_KEY', '', 'secret');
      `);
    } finally { key.fill(0); legacy.client.close(); }

    const current = openDatabase(database);
    try {
      expect(verifyDatabase(database)).toBe(expectedMigrations);
      const notice = updateNotice();
      expect(notice?.migrations).toBe(expectedMigrations - historicalCount);
      expect(notice?.backup && existsSync(notice.backup)).toBe(true);
      expect(current.orm.select().from(managedBackups).all())
        .toContainEqual(expect.objectContaining({ path: notice?.backup }));
      expect(current.orm.select().from(repositories).get()).toMatchObject({ nodeId: "node-release", localRevision: 1 });
      expect(repositoryNotes(repositoryId, current.orm)[0]).toMatchObject({ title: "Existing note", revision: 1 });
      const [profile] = repositorySetup(repositoryId, current.orm);
      expect(profile).toMatchObject({ revision: 1, items: [{ revision: 1, value: "24" }], variables: [{ revision: 1 }] });
      const currentKey = await unwrapKey(passphrase, vaultEnvelope(current.orm)!);
      expect(current.orm.select().from(credentials).get()).toMatchObject({
        validation: "observed", validatedAt: "2026-01-01", accessCheck: null,
      });
      expect(readSecret(current.orm, currentKey!, "token", "credential:one:token")).toBe("fixture credential");
      expect(actualEnvironmentValue(current.orm, {
        repositoryId, profileId: profile.id, variableId: profile.variables[0].id,
      }, currentKey!)).toBe("fixture actual value");
      currentKey?.fill(0);
    } finally { current.client.close(); }
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
}, 15_000);
