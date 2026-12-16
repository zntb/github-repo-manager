import { expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { openDatabase } from "../src/server/db";
import { accounts, credentials, repositories, repositoryCredentials, secrets, syncRecords } from "../src/server/db/schema";
import { GitHubClient, repositoryLocator } from "../src/server/github/client";
import { persistImport } from "../src/server/github/imports";
import { fixtureTransport } from "./support/fixture-transport";
import { fixtureRepository } from "./support/github";

test("validates paths and only follows pagination from the approved endpoint", async () => {
  expect(repositoryLocator("https://github.com/test-org/test")).toEqual({ owner: "test-org", name: "test" });
  for (const invalid of ["https://git.example/test-org/test", "https://github.com/test-org/repo?x=1",
    "https://github.com/test-org/../test", "test-org/..", "https://github.com/test-org/test/issues"]) {
    expect(repositoryLocator(invalid)).toBeUndefined();
  }
  const url = "https://api.github.com/user/repos?per_page=30&page=1";
  const client = new GitHubClient(fixtureTransport({
    [`GET ${url}`]: () => Response.json([fixtureRepository], {
      headers: { link: '<https://api.github.com/user/repos?per_page=30&page=2>; rel="next"' },
    }),
  }));
  await expect(client.list("fixture", "personal", "fixture", 1)).resolves.toMatchObject({ next: 2 });
  const offsite = new GitHubClient(async () => Response.json([], {
    headers: { link: '<https://other.example/user/repos?per_page=30&page=2>; rel="next"' },
  }));
  await expect(offsite.list("fixture", "personal", "fixture", 1)).rejects.toMatchObject({ code: "invalid-response" });
});

test("import upserts stable IDs, preserves local fields, and retains both credential links", async () => {
  const { client, orm } = openDatabase(":memory:");
  try {
    orm.insert(accounts).values({ id: "local-user", nodeId: "stable-user", login: "fixture" }).run();
    for (const id of ["one", "two"]) {
      orm.insert(secrets).values({ id, binding: id, version: 1, nonce: Buffer.alloc(0),
        tag: Buffer.alloc(0), ciphertext: Buffer.alloc(0) }).run();
      orm.insert(credentials).values({ id, secretId: id, accountId: "local-user", label: id, ownerKind: "personal",
        resourceOwner: "fixture", validation: "observed", validatedAt: "2026-12-01" }).run();
    }
    const adapter = new GitHubClient(async () => Response.json(fixtureRepository));
    const entry = await adapter.repository("fixture", { owner: "test-org", name: "test" });
    const id = persistImport(orm, "one", 1, entry);
    orm.update(repositories).set({ localEditedAt: "2026-12-01" }).where(eq(repositories.id, id)).run();
    expect(persistImport(orm, "two", 1, {
      ...entry, name: "renamed", owner: "new-owner", fullName: "new-owner/renamed", webUrl: "https://github.com/new-owner/renamed",
    })).toBe(id);
    expect(orm.select().from(repositories).all()).toMatchObject([
      { id, fullName: "new-owner/renamed", localEditedAt: "2026-12-01" },
    ]);
    expect(orm.select().from(repositoryCredentials).all()).toHaveLength(2);
  } finally { client.close(); }
});

test("reimport stores the fork source and marks the saved commit snapshot stale after a branch change", async () => {
  const { client, orm } = openDatabase(":memory:");
  try {
    orm.insert(accounts).values({ id: "local-user", nodeId: "stable-user", login: "fixture" }).run();
    orm.insert(secrets).values({ id: "one", binding: "one", version: 1, nonce: Buffer.alloc(0),
      tag: Buffer.alloc(0), ciphertext: Buffer.alloc(0) }).run();
    orm.insert(credentials).values({ id: "one", secretId: "one", accountId: "local-user", label: "one",
      ownerKind: "personal", resourceOwner: "fixture", validation: "observed", validatedAt: "2026-12-01" }).run();
    const parent = { full_name: "upstream/original", html_url: "https://github.com/upstream/original" };
    const adapter = new GitHubClient(async () => Response.json({
      ...fixtureRepository, fork: true, archived: true, parent,
    }));
    const entry = await adapter.repository("fixture", { owner: "test-org", name: "test" });
    const id = persistImport(orm, "one", 1, entry);
    orm.insert(syncRecords).values({
      repositoryId: id, status: "complete", message: "Synced.", attemptedAt: "2026-12-01", commitState: "current",
    }).run();
    expect(persistImport(orm, "one", 1, { ...entry, defaultBranch: "stable" })).toBe(id);
    expect(orm.select().from(repositories).get()).toMatchObject({
      fork: true, archived: true, forkParent: { fullName: "upstream/original", webUrl: parent.html_url },
    });
    expect(orm.select().from(syncRecords).get()?.commitState).toBe("stale");
  } finally { client.close(); }
});
