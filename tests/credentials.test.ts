import { randomBytes } from "node:crypto";
import { expect, test, vi } from "vitest";
import { openDatabase } from "../src/server/db";
import { accounts, credentials, repositories, repositoryCredentials, secrets, validators } from "../src/server/db/schema";
import { checkCredential, disconnectCredential, disconnectPreview, getCredential, preferCredential,
  replaceCredentialRecord, tokenProblem, validToken } from "../src/server/github/credentials";
import { github, GitHubFailure } from "../src/server/github/client";
import { encryptedSecret, readSecret } from "../src/server/vault";

test("explains a refused token by its type", () => {
  expect(validToken("github_pat_fixture_alpha")).toBe(true);
  expect(validToken("ghp_" + "a".repeat(36))).toBe(false);
  expect(tokenProblem("")).toContain("fine-grained GitHub personal access token");
  expect(tokenProblem(undefined)).toContain("fine-grained GitHub personal access token");
  expect(tokenProblem("ghp_" + "a".repeat(36))).toContain("Classic ghp_ tokens are not supported");
  expect(tokenProblem("gho_fixture")).toContain("must start with github_pat_");
  expect(tokenProblem("plain-text")).toContain("must start with github_pat_");
  expect(tokenProblem("github_pat_ with space")).toContain("not valid");
});

test("access checks discard stale results, clear the token buffer and respect saved cooldowns", async () => {
  const { client, orm } = openDatabase(":memory:");
  const key = randomBytes(32);
  const account = { nodeId: "stable-user", login: "alpha", name: null };
  const user = vi.spyOn(github, "user").mockResolvedValue(account);
  const list = vi.spyOn(github, "list").mockResolvedValue({ repositories: [], next: null });
  try {
    orm.insert(accounts).values({ id: "local-user", ...account }).run();
    orm.insert(secrets).values(encryptedSecret(key, "credential:one:token", "fixture", "one")).run();
    orm.insert(credentials).values({ id: "one", secretId: "one", accountId: "local-user", label: "Test",
      ownerKind: "personal", resourceOwner: "alpha", validation: "observed", validatedAt: "2026-01-01" }).run();
    const check = () => checkCredential(orm, "one", () => key);
    await check();
    expect(getCredential("one", orm)).toMatchObject({ validation: "empty", accessCheck: { status: "no-sample" } });
    expect(user.mock.calls[0][0]).toEqual(Buffer.alloc(7));
    const previous = getCredential("one", orm);
    list.mockImplementationOnce(async () => {
      replaceCredentialRecord(orm, previous, account, "replacement", key, 1);
      return { repositories: [], next: null };
    });
    await expect(check()).rejects.toMatchObject({ status: 409 });
    expect(getCredential("one", orm)).toMatchObject({ revision: 2, accessCheck: null, validation: "observed" });
    const until = Date.now() + 120_000;
    user.mockRejectedValueOnce(new GitHubFailure("rate-limit", 429, until));
    await check();
    expect(getCredential("one", orm)).toMatchObject({ rateLimitedUntil: until,
      validation: "failed", accessCheck: { status: "failed", code: "rate-limit" } });
    await expect(check()).rejects.toMatchObject({ status: 429 });
    expect(user).toHaveBeenCalledTimes(3);
    expect(list).toHaveBeenCalledTimes(2);
  } finally {
    user.mockRestore();
    list.mockRestore();
    client.close();
  }
});

test("rotation verifies account identity, invalidates the old revision, and disconnect isolates links", () => {
  const { client, orm } = openDatabase(":memory:");
  const key = randomBytes(32);
  try {
    orm.insert(accounts).values({ id: "local-user", nodeId: "stable-user", login: "alpha" }).run();
    orm.insert(repositories).values({ id: "repo", nodeId: "stable", name: "test", fullName: "alpha/test",
      owner: "alpha", visibility: "private", webUrl: "https://github.com/alpha/test", archived: false, fork: false,
      defaultBranch: "main", githubCreatedAt: "2025-01-01" }).run();
    for (const id of ["one", "two"]) {
      const secret = encryptedSecret(key, `credential:${id}:token`, "old fixture", id);
      orm.insert(secrets).values(secret).run();
      orm.insert(credentials).values({ id, secretId: id, accountId: "local-user", label: id, ownerKind: "personal",
        resourceOwner: "alpha", validation: "observed", validatedAt: "2026-12-01" }).run();
      orm.insert(repositoryCredentials).values({ repositoryId: "repo", credentialId: id, access: "available",
        checkedAt: "2026-01-01", lastSuccessAt: "2026-01-01" }).run();
      orm.insert(validators).values({ repositoryId: "repo", credentialId: id, credentialRevision: 1,
        endpoint: "/repos/alpha/test", representation: "fixture", etag: '"fixture"', snapshot: {} }).run();
    }
    const previous = getCredential("one", orm);
    const beforeRotation = disconnectPreview(orm, "one");
    expect(beforeRotation).toMatchObject({ localOnly: 0, shared: 1 });
    expect(() => replaceCredentialRecord(orm, previous, { nodeId: "wrong", login: "other", name: null },
      "replacement", key, 1)).toThrow(/different GitHub account/);
    expect(getCredential("one", orm).revision).toBe(1);
    const matched = { nodeId: "stable-user", login: "renamed", name: "Renamed" };
    replaceCredentialRecord(orm, previous, matched, "replacement", key, 1);
    expect(getCredential("one", orm)).toMatchObject({ revision: 2, resourceOwner: "renamed" });
    expect(readSecret(orm, key, "one", "credential:one:token")).toBe("replacement");
    expect(orm.select().from(validators).all()).toMatchObject([{ credentialId: "two" }]);
    expect(orm.select().from(repositoryCredentials).all()).toMatchObject([
      { credentialId: "one", access: "unknown", lastSuccessAt: null },
      { credentialId: "two", access: "available" },
    ]);
    expect(() => replaceCredentialRecord(orm, previous, matched, "old revision", key, 1)).toThrow(/credential changed/);
    preferCredential(orm, "repo", "two");
    expect(() => disconnectCredential(orm, "one", beforeRotation.version)).toThrow(/changed/);
    const beforeRemoval = disconnectPreview(orm, "two");
    disconnectCredential(orm, "one", disconnectPreview(orm, "one").version);
    expect(orm.select().from(repositoryCredentials).all()).toMatchObject([{ credentialId: "two", preferred: true }]);
    expect(() => disconnectCredential(orm, "two", beforeRemoval.version)).toThrow(/changed/);
    const last = disconnectPreview(orm, "two");
    expect(last).toMatchObject({ localOnly: 1, shared: 0 });
    disconnectCredential(orm, "two", last.version);
    expect(orm.select().from(repositoryCredentials).all()).toEqual([]);
    expect(orm.select().from(secrets).all()).toEqual([]);
    expect(orm.select().from(repositories).all()).toHaveLength(1);
  } finally { client.close(); }
});
