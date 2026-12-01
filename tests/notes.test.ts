import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { accounts, credentials, repositories, repositoryCredentials, secrets } from "../src/server/db/schema";
import { repositoryLocalAction, repositoryNotes } from "../src/server/repository-local";

test("note operations validate input, track edit times, and remove dependents atomically", () => {
  const { client, orm } = openDatabase(":memory:");
  try {
    orm.insert(repositories).values({
      id: "local", nodeId: "remote", name: "test", fullName: "alpha/test", owner: "alpha",
      visibility: "private", webUrl: "https://github.com/alpha/test", archived: false, fork: false,
      defaultBranch: "main", githubCreatedAt: "2025-01-01",
    }).run();
    orm.insert(accounts).values({ id: "account", nodeId: "remote-user", login: "alpha" }).run();
    orm.insert(secrets).values({ id: "secret", binding: "fixture", version: 1, nonce: Buffer.alloc(0),
      tag: Buffer.alloc(0), ciphertext: Buffer.alloc(0) }).run();
    orm.insert(credentials).values({ id: "credential", secretId: "secret", label: "Fixture", accountId: "account",
      ownerKind: "personal", resourceOwner: "alpha", validation: "observed", validatedAt: "2025-01-01" }).run();
    orm.insert(repositoryCredentials).values({ repositoryId: "local", credentialId: "credential", access: "available",
      checkedAt: "2025-01-01" }).run();
    const repositoryId = "local";
    expect(() => repositoryLocalAction(orm, { action: "saveNote", repositoryId, title: " ", body: "" })).toThrow(/title/);
    repositoryLocalAction(orm, { action: "saveNote", repositoryId, title: "Draft", body: "<markup>" }, "2026-01-01");
    const [note] = repositoryNotes(repositoryId, orm);
    repositoryLocalAction(orm, { action: "saveNote", repositoryId, noteId: note.id, title: "Updated", body: "Plain" }, "2026-02-01");
    expect(repositoryNotes(repositoryId, orm)).toMatchObject([
      { title: "Updated", body: "Plain", createdAt: "2026-01-01", updatedAt: "2026-02-01" },
    ]);
    expect(orm.select().from(repositories).get()?.localEditedAt).toBe("2026-02-01");
    expect(() => repositoryLocalAction(orm, { action: "remove", repositoryId })).toThrow(/Confirm/);
    client.exec("CREATE TRIGGER reject_note_deletion BEFORE DELETE ON repository_note BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
    expect(() => repositoryLocalAction(orm, { action: "remove", repositoryId, confirm: "alpha/test" })).toThrow(/fixture failure/);
    expect(orm.select().from(repositoryCredentials).all()).toHaveLength(1);
    expect(repositoryNotes(repositoryId, orm)).toHaveLength(1);
    client.exec("DROP TRIGGER reject_note_deletion");
    repositoryLocalAction(orm, { action: "remove", repositoryId, confirm: "alpha/test" });
    expect(repositoryNotes(repositoryId, orm)).toHaveLength(0);
    expect(orm.select().from(repositoryCredentials).all()).toHaveLength(0);
    expect(orm.select().from(credentials).all()).toHaveLength(1);
  } finally { client.close(); }
});
