import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { accounts, credentials, repositories, repositoryCredentials, secrets, validators } from "../src/server/db/schema";
import { disconnectCredential, getCredential, preferCredential, replaceCredentialRecord, tokenProblem, validToken } from "../src/server/github/credentials";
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
    disconnectCredential(orm, "one");
    expect(orm.select().from(repositoryCredentials).all()).toMatchObject([{ credentialId: "two", preferred: true }]);
    disconnectCredential(orm, "two");
    expect(orm.select().from(repositoryCredentials).all()).toEqual([]);
    expect(orm.select().from(secrets).all()).toEqual([]);
    expect(orm.select().from(repositories).all()).toHaveLength(1);
  } finally { client.close(); }
});
