import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import type { RemoteRepository } from "../src/lib/repository";
import { retrySelection, syncFailureCause, type SyncFailureCode } from "../src/lib/sync";
import { syncSelection } from "../src/lib/sync-selection";
import { openDatabase } from "../src/server/db";
import { accounts, bulkResults, bulkRuns, credentials, repositories, repositoryCredentials, secrets, syncRecords, validators } from "../src/server/db/schema";
import { GitHubClient, GitHubFailure } from "../src/server/github/client";
import { bulkState, cancelBulk, processBulk, resumeBulk, startBulk } from "../src/server/github/bulk";
import { readSnapshots, syncRepository } from "../src/server/github/sync";
import { syncAccounts } from "../src/server/github/sync-selection";
import { RequestError } from "../src/server/http";
import { repositoryLocalAction, repositoryNotes, unavailableRepositories } from "../src/server/repository-local";
import { encryptedSecret } from "../src/server/vault";
import { fixtureRepository } from "./support/github";

const initial: RemoteRepository = {
  nodeId: "stable", name: "test", fullName: "alpha/test", owner: "alpha", visibility: "private",
  webUrl: "https://github.com/alpha/test", archived: false, fork: false, defaultBranch: "main",
  githubCreatedAt: "2025-01-01", githubUpdatedAt: null, githubPushedAt: null, description: null,
};
const sha = "a".repeat(40);
const commit = { sha, subject: "Fixture commit", date: null, url: `${initial.webUrl}/commit/${sha}` };

function seed() {
  const { orm, client } = openDatabase(":memory:");
  const key = randomBytes(32);
  orm.insert(repositories).values({ id: "local", ...initial }).run();
  orm.insert(accounts).values({ id: "user", nodeId: "user", login: "alpha" }).run();
  for (const id of ["preferred", "alternate"]) {
    const record = encryptedSecret(key, `credential:${id}:token`, id, id);
    orm.insert(secrets).values(record).run();
    orm.insert(credentials).values({ id, secretId: id, accountId: "user", resourceOwner: "alpha",
      ownerKind: "personal", label: id, validation: "observed", validatedAt: "2026-01-01" }).run();
    orm.insert(repositoryCredentials).values({ credentialId: id, repositoryId: "local", access: "available",
      checkedAt: "2026-01-01", preferred: id === "preferred" }).run();
  }
  return { orm, client, key: () => key };
}

test("refetches metadata when the default branch changes and treats a confirmed empty result as success", async () => {
  let metadata = 0;
  const client = {
    repository: async () => ({ ...initial, defaultBranch: ++metadata === 1 ? "main" : "stable" }),
    latestCommit: async (_token: string, repository: RemoteRepository) => {
      if (repository.defaultBranch === "main") throw new GitHubFailure("unavailable", 404);
      return commit;
    },
  };
  await expect(readSnapshots(client, "fixture", initial)).resolves.toMatchObject({
    metadata: { defaultBranch: "stable" }, commit,
  });
  const empty = new GitHubClient(async url => String(url).includes("/commits")
    ? Response.json({ message: "Git Repository is empty." }, { status: 409 }) : Response.json(fixtureRepository));
  const repository = await empty.repository("fixture", { owner: "test-org", name: "test" });
  await expect(empty.latestCommit("fixture", repository)).resolves.toBeNull();
});

test("coalesces overlapping syncs, preserves local data, and tries other credentials on access failure", async () => {
  const { orm, client, key } = seed();
  try {
    const seen: string[] = [];
    let finish!: (value: typeof commit) => void;
    const remote = {
      repository: async (token: string | Buffer) => {
        const label = typeof token === "string" ? token : token.toString("utf8");
        seen.push(label);
        if (label === "preferred") throw new GitHubFailure("permission", 403);
        return { ...initial, description: "Refreshed" };
      },
      latestCommit: () => new Promise<typeof commit>(resolve => { finish = resolve; }),
    };
    const first = syncRepository(orm, "local", key, remote);
    expect(syncRepository(orm, "local", key, remote)).toBe(first);
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
    repositoryLocalAction(orm, { action: "saveNote", repositoryId: "local", title: "During sync", body: "Still local" }, "2026-12-01T10:00:00Z");
    finish(commit);
    expect(await first).toMatchObject({ status: "complete" });
    expect(seen).toEqual(["preferred", "alternate"]);
    expect(repositoryNotes("local", orm)[0].title).toBe("During sync");
    expect(orm.select().from(repositories).get()).toMatchObject({ description: "Refreshed", localEditedAt: "2026-12-01T10:00:00Z" });
    expect(orm.select().from(syncRecords).get()).toMatchObject({ commitSha: sha, commitDate: null });
    const check = await syncRepository(orm, "local", key, {
      repository: async () => ({ ...initial, description: "New metadata" }),
      latestCommit: async () => { throw new GitHubFailure("unavailable", 404); },
    });
    expect(check.status).toBe("partial");
    expect(orm.select().from(syncRecords).get()).toMatchObject({ commitState: "stale", commitSha: sha });
    expect(orm.select().from(repositories).get()?.description).toBe("New metadata");
  } finally { client.close(); }
});

test("local cleanup requires all links to be unavailable and rejects stale reviews", async () => {
  const { orm, client, key } = seed();
  try {
    orm.insert(accounts).values({ id: "other", nodeId: "other", login: "beta" }).run();
    orm.update(credentials).set({ accountId: "other" }).where(eq(credentials.id, "alternate")).run();
    const missing = {
      repository: async () => { throw new GitHubFailure("unavailable", 404); },
      latestCommit: async () => commit,
    };
    await syncRepository(orm, "local", key, missing, { accountIds: ["user"] });
    expect(unavailableRepositories(orm)).toEqual([]);
    await syncRepository(orm, "local", key, missing);
    const [review] = unavailableRepositories(orm);
    expect(review).toMatchObject({ repositoryId: "local", fullName: initial.fullName, revision: 1 });
    const remove = { ...review, action: "removeUnavailable", confirm: review.fullName };
    expect(() => repositoryLocalAction(orm, { ...remove, attemptedAt: "older" })).toThrow(/changed/);
    repositoryLocalAction(orm, { action: "saveNote", repositoryId: "local", title: "Keep", body: "Offline" });
    expect(() => repositoryLocalAction(orm, remove)).toThrow(/another tab/);
    const [updated] = unavailableRepositories(orm);
    orm.update(repositoryCredentials).set({ access: "unknown" }).where(eq(repositoryCredentials.credentialId, "alternate")).run();
    expect(unavailableRepositories(orm)).toEqual([]);
    expect(() => repositoryLocalAction(orm, { ...remove, ...updated })).toThrow(/changed/);
    await syncRepository(orm, "local", key, { ...missing, repository: async () => initial });
    expect(unavailableRepositories(orm)).toEqual([]);
    expect(repositoryNotes("local", orm)[0].title).toBe("Keep");
  } finally { client.close(); }
});

test("a shared repository uses only selected accounts, including when preferred credentials fail", async () => {
  const { orm, client, key } = seed();
  try {
    orm.insert(accounts).values({ id: "other", nodeId: "other", login: "beta" }).run();
    orm.update(credentials).set({ accountId: "other" }).where(eq(credentials.id, "alternate")).run();
    const seen: string[] = [];
    const remote = {
      repository: async (token: string | Buffer) => {
        seen.push(token.toString());
        if (token.toString() === "preferred") throw new GitHubFailure("permission", 403);
        return initial;
      },
      latestCommit: async () => commit,
    };
    const first = syncRepository(orm, "local", key, remote, { accountIds: ["user"] });
    expect(() => syncRepository(orm, "local", key, remote, { accountIds: ["other"] })).toThrow(/different account/);
    await expect(first).resolves.toMatchObject({ status: "failed", failureCode: "permission" });
    expect(seen).toEqual(["preferred"]);
    await expect(syncRepository(orm, "local", key, remote, { accountIds: ["other"] }))
      .resolves.toMatchObject({ status: "complete" });
    expect(seen).toEqual(["preferred", "alternate"]);
  } finally { client.close(); }
});

test("discards remote writes after a credential revision changes while a job is in flight", async () => {
  const { orm, client, key } = seed();
  try {
    let finish!: (value: RemoteRepository) => void;
    const first = syncRepository(orm, "local", key, {
      repository: () => new Promise(resolve => { finish = resolve; }),
      latestCommit: async () => commit,
    });
    orm.update(credentials).set({ revision: 2 }).where(eq(credentials.id, "preferred")).run();
    finish({ ...initial, description: "Stale result" });
    await expect(first).rejects.toThrow(/credential changed/);
    expect(orm.select().from(syncRecords).all()).toEqual([]);
    expect(orm.select().from(repositories).get()?.description).toBeNull();
  } finally { client.close(); }
});

test("persists reusable snapshots under the credential revision without transferring validators to fallback credentials", async () => {
  const { orm, client, key } = seed();
  try {
    let denyPreferred = false;
    const headers: Array<[string | null, string | null]> = [];
    const adapter = new GitHubClient(async (_url, init) => {
      const request = new Headers(init?.headers);
      const auth = request.get("authorization");
      const etag = request.get("if-none-match");
      headers.push([auth, etag]);
      if (denyPreferred && auth === "Bearer preferred") return Response.json({}, { status: 403 });
      return Response.json({ ...fixtureRepository, node_id: "stable", name: "test", owner: { login: "alpha" },
        full_name: "alpha/test", html_url: initial.webUrl }, { headers: { etag: '"verified"' } });
    });
    const remote = { repository: adapter.repository.bind(adapter), latestCommit: async () => commit };
    expect((await syncRepository(orm, "local", key, remote)).status).toBe("complete");
    denyPreferred = true;
    expect((await syncRepository(orm, "local", key, remote)).status).toBe("complete");
    expect(headers).toEqual([["Bearer preferred", null], ["Bearer preferred", '"verified"'], ["Bearer alternate", null]]);
    expect(orm.select().from(validators).all()).toMatchObject([
      { credentialId: "preferred", credentialRevision: 1 }, { credentialId: "alternate", credentialRevision: 1 },
    ]);
  } finally { client.close(); }
});

test("skips commit and stack reads when the repository metadata matches the last complete sync", async () => {
  const { orm, client, key } = seed();
  try {
    let metadata = { ...initial, githubUpdatedAt: "2026-01-01T00:00:00Z" };
    let commits = 0;
    let scans = 0;
    const remote = {
      repository: async () => metadata,
      latestCommit: async () => { commits++; return commit; },
      contents: async () => { scans++; return []; },
      languages: async () => [],
    };
    expect((await syncRepository(orm, "local", key, remote)).status).toBe("complete");
    expect(commits).toBe(1);
    const firstScans = scans;
    expect(firstScans).toBeGreaterThan(0);
    expect(await syncRepository(orm, "local", key, remote)).toMatchObject({
      status: "complete", message: "No changes since the last sync.",
    });
    expect(commits).toBe(1);
    expect(scans).toBe(firstScans);
    metadata = { ...metadata, githubPushedAt: "2026-01-02T00:00:00Z" };
    expect(await syncRepository(orm, "local", key, remote)).toMatchObject({
      status: "complete", message: "Repository refreshed.",
    });
    expect(commits).toBe(2);
  } finally { client.close(); }
});

test("thorough sync bypasses caches and scans unchanged repositories again", async () => {
  const { orm, client, key } = seed();
  try {
    const metadata = { ...initial, githubUpdatedAt: "2026-01-01T00:00:00Z" };
    let metadataCalls = 0;
    let commitCalls = 0;
    let scans = 0;
    const remote = {
      repository: async () => { metadataCalls++; return metadata; },
      latestCommit: async () => { commitCalls++; return commit; },
      contents: async () => { scans++; return []; },
      languages: async () => [],
    };
    expect((await syncRepository(orm, "local", key, remote)).status).toBe("complete");
    const before = { metadataCalls, commitCalls, scans };
    const fresh = new Map([["preferred", metadata]]);
    expect(await syncRepository(orm, "local", key, remote, { fresh })).toMatchObject({
      status: "complete", message: "No changes since the last sync.",
    });
    expect({ metadataCalls, commitCalls, scans }).toEqual(before);
    expect(await syncRepository(orm, "local", key, remote, { fresh, thorough: true })).toMatchObject({
      status: "complete", message: "Repository refreshed.",
    });
    expect(metadataCalls).toBe(before.metadataCalls + 1);
    expect(commitCalls).toBe(before.commitCalls + 1);
    expect(scans).toBeGreaterThan(before.scans);
  } finally { client.close(); }
});

test("uses fresh listed metadata without repository requests and skips unchanged commits", async () => {
  const { orm, client, key } = seed();
  try {
    let metadataCalls = 0;
    let commitCalls = 0;
    const metadata = { ...initial, githubUpdatedAt: "2026-01-01T00:00:00Z" };
    const remote = {
      repository: async () => { metadataCalls++; return metadata; },
      latestCommit: async () => { commitCalls++; return commit; },
      contents: async () => [],
      languages: async () => [],
    };
    const fresh = new Map([["preferred", metadata]]);
    expect((await syncRepository(orm, "local", key, remote, { fresh })).status).toBe("complete");
    expect(metadataCalls).toBe(0);
    expect(commitCalls).toBe(1);
    expect(await syncRepository(orm, "local", key, remote, { fresh })).toMatchObject({
      status: "complete", message: "No changes since the last sync.",
    });
    expect(metadataCalls).toBe(0);
    expect(commitCalls).toBe(1);
    const changed = { ...metadata, githubPushedAt: "2026-01-02T00:00:00Z" };
    await syncRepository(orm, "local", key, remote, { fresh: new Map([["preferred", changed]]) });
    expect(metadataCalls).toBe(0);
    expect(commitCalls).toBe(2);
  } finally { client.close(); }
});

test("fetches full metadata when a listed fork has no parent source", async () => {
  const { orm, client, key } = seed();
  try {
    const parent = { fullName: "upstream/original", webUrl: "https://github.com/upstream/original" };
    const fork: RemoteRepository = { ...initial, fork: true, forkParent: parent };
    let metadataCalls = 0;
    const listed: RemoteRepository = { ...fork, forkParent: null };
    const remote = {
      repository: async () => { metadataCalls++; return fork; },
      latestCommit: async () => commit,
      contents: async () => [], languages: async () => [],
    };
    expect((await syncRepository(orm, "local", key, remote, { fresh: new Map([["preferred", listed]]) })).status).toBe("complete");
    expect(metadataCalls).toBe(1);
    expect(orm.select().from(repositories).get()).toMatchObject({ fork: true, forkParent: parent });
    expect(orm.select().from(syncRecords).get()?.syncedMetadata).toMatchObject({ forkParent: parent });
  } finally { client.close(); }
});

test("updates the stored fork source when the parent changes or the fork status clears", async () => {
  const { orm, client, key } = seed();
  try {
    const oldParent = { fullName: "upstream/original", webUrl: "https://github.com/upstream/original" };
    const newParent = { fullName: "new-upstream/moved", webUrl: "https://github.com/new-upstream/moved" };
    let metadata: RemoteRepository = { ...initial, fork: true, forkParent: oldParent };
    const remote = {
      repository: async () => metadata,
      latestCommit: async () => commit,
      contents: async () => [], languages: async () => [],
    };
    expect((await syncRepository(orm, "local", key, remote)).status).toBe("complete");
    expect(orm.select().from(repositories).get()).toMatchObject({ fork: true, forkParent: oldParent });
    metadata = { ...metadata, forkParent: newParent };
    expect(await syncRepository(orm, "local", key, remote)).toMatchObject({
      status: "complete", message: "Repository refreshed.",
    });
    expect(orm.select().from(repositories).get()).toMatchObject({ fork: true, forkParent: newParent });
    expect(orm.select().from(syncRecords).get()?.syncedMetadata).toMatchObject({ forkParent: newParent });
    metadata = { ...metadata, fork: false, forkParent: null };
    expect((await syncRepository(orm, "local", key, remote)).status).toBe("complete");
    expect(orm.select().from(repositories).get()).toMatchObject({ fork: false, forkParent: null });
  } finally { client.close(); }
});

test("persists the earliest retry time and clears the failure after a successful sync", async () => {
  const { orm, client, key } = seed();
  try {
    const earliest = Date.now() + 120_000;
    const remote = {
      repository: async (token: string) => {
        throw new GitHubFailure("rate-limit", 429, token === "preferred" ? earliest + 60_000 : earliest);
      },
      latestCommit: async () => commit,
    };
    const result = await syncRepository(orm, "local", key, remote);
    expect(result).toMatchObject({ status: "deferred", failureCode: "rate-limit", retryAt: earliest });
    expect(orm.select().from(syncRecords).get()).toMatchObject({ failureCode: "rate-limit", retryAt: earliest });
    orm.update(credentials).set({ rateLimitedUntil: null }).run();
    await syncRepository(orm, "local", key, { ...remote, repository: async () => initial });
    expect(orm.select().from(syncRecords).get()).toMatchObject({ status: "complete", failureCode: null, retryAt: null });
  } finally { client.close(); }
});

test("a retry starts with no results and reports only two of ten prior repositories", async () => {
  const { orm, client, key } = seed();
  const original = globalThis.fetch;
  try {
    for (let position = 0; position < 10; position++) {
      const id = position === 0 ? "local" : `repo-${position}`;
      if (position) {
        orm.insert(repositories).values({ ...initial, id, nodeId: id, name: id, fullName: `alpha/${id}` }).run();
        orm.insert(repositoryCredentials).values({ repositoryId: id, credentialId: "preferred",
          access: "available", checkedAt: "2026-01-01" }).run();
      }
      orm.insert(bulkResults).values({ repositoryId: id, position, message: "Earlier result", attemptedAt: "2026-01-01",
        status: position === 0 ? "partial" : position === 9 ? "failed" : "complete", unchanged: position === 1 }).run();
    }
    globalThis.fetch = async () => Response.json({}, { status: 401 });
    const id = startBulk(orm, "selected", "incomplete", ["user"]);
    const pending = bulkState(orm);
    expect(pending.run).toMatchObject({ total: 2, logins: ["alpha"], startedAt: expect.any(String) });
    expect(pending.summary).toEqual([]);
    expect(bulkState(orm, 1, true).summary).toHaveLength(10);
    await processBulk(orm, id, key);
    orm.update(accounts).set({ login: "renamed" }).run();
    const current = bulkState(orm);
    expect(current.run).toMatchObject({ status: "completed", logins: ["alpha"], startedAt: pending.run!.startedAt });
    expect(current.summary.map(row => row.repositoryId)).toEqual(["local", "repo-9"]);
    expect(current.report.counts).toEqual({ refreshed: 0, unchanged: 0, failed: 2, deferred: 0, partial: 0 });
    const latest = bulkState(orm, 1, true);
    expect(latest.summary).toHaveLength(10);
    expect(latest.report.counts).toEqual({ refreshed: 7, unchanged: 1, failed: 2, deferred: 0, partial: 0 });
    orm.delete(repositoryCredentials).where(eq(repositoryCredentials.repositoryId, "repo-9")).run();
    await processBulk(orm, startBulk(orm, "linked"), key);
    expect(bulkState(orm).summary).toHaveLength(9);
    const afterDisconnect = bulkState(orm, 1, true);
    expect(afterDisconnect.summary).toContainEqual(expect.objectContaining({ repositoryId: "repo-9", linked: false }));
    expect(retrySelection(afterDisconnect.retries).ready.has("repo-9")).toBe(false);
  } finally {
    globalThis.fetch = original;
    client.close();
  }
});

test("rechecks cooldowns before retry and skips deferred credentials even during discovery", async () => {
  const { orm, client, key } = seed();
  const original = globalThis.fetch;
  try {
    const requests: string[] = [];
    globalThis.fetch = async (input, init) => {
      requests.push(new Request(input, init).headers.get("authorization")!);
      return Response.json({}, { status: 401 });
    };
    const until = Date.now() + 120_000;
    orm.update(credentials).set({ rateLimitedUntil: until }).run();
    const id = startBulk(orm, "connections");
    await processBulk(orm, id, key);
    const deferred = bulkState(orm);
    expect(deferred.report.counts.deferred).toBe(1);
    expect(deferred.run?.discovery.errors).toHaveLength(2);
    expect(retrySelection(deferred.retries)).toEqual({ ready: new Set(), waiting: 1, next: until });
    expect(() => startBulk(orm, "selected", "incomplete")).toThrow(/eligible/);
    expect(bulkState(orm).run?.id).toBe(id);
    expect(requests).toEqual([]);
    orm.update(credentials).set({ rateLimitedUntil: until - 180_000 }).where(eq(credentials.id, "alternate")).run();
    expect(retrySelection(bulkState(orm).retries).ready.size).toBe(1);
    orm.insert(accounts).values({ id: "other", nodeId: "other", login: "beta" }).run();
    orm.update(credentials).set({ accountId: "other" }).where(eq(credentials.id, "alternate")).run();
    expect(retrySelection(bulkState(orm).retries, ["user"]).ready.size).toBe(0);
    expect(() => startBulk(orm, "selected", "incomplete", ["user"])).toThrow(/eligible/);
    const retry = startBulk(orm, "selected", "incomplete");
    await processBulk(orm, retry, key);
    expect(requests).toEqual(["Bearer alternate"]);
  } finally {
    globalThis.fetch = original;
    client.close();
  }
});

test("the sync preview counts each account, credential and shared repository once and detects changed links", async () => {
  const { orm, client, key } = seed();
  try {
    const original = syncAccounts(orm);
    expect(original).toMatchObject([{ login: "alpha", credentialCount: 2, repositoryIds: ["local"] }]);
    expect(syncSelection(original, [])).toMatchObject({ accounts: [], credentials: 0, repositories: 0, missing: false });
    expect(syncSelection(original, ["gone"]).missing).toBe(true);
    orm.insert(accounts).values({ id: "other", nodeId: "other", login: "beta" }).run();
    orm.update(credentials).set({ accountId: "other" }).where(eq(credentials.id, "alternate")).run();
    const shared = syncAccounts(orm);
    expect(syncSelection(shared)).toMatchObject({ credentials: 2, repositories: 1 });
    expect(syncSelection(shared, ["user"])).toMatchObject({ credentials: 1, repositories: 1 });
    expect(() => startBulk(orm, "connections", undefined, undefined, original.map(row => row.version))).toThrow(/Review/);
    const versions = shared.map(row => row.version);
    orm.delete(repositoryCredentials).where(eq(repositoryCredentials.credentialId, "alternate")).run();
    expect(syncSelection(syncAccounts(orm), ["other"])).toMatchObject({ credentials: 1, repositories: 0 });
    expect(() => startBulk(orm, "linked", undefined, undefined, versions)).toThrow(/Review/);
    expect(bulkState(orm).run).toBeNull();
    const id = startBulk(orm, "connections", undefined, ["user"], [shared[0].version]);
    expect(bulkState(orm).run).toMatchObject({ accountIds: ["user"], discovery: { total: 1 } });
    cancelBulk(orm, id);
    await processBulk(orm, id, key);
  } finally { client.close(); }
});

test("an all-accounts preview freezes the logins on pause and refuses to resume with a missing account", async () => {
  const { orm, client } = seed();
  try {
    const versions = syncAccounts(orm).map(account => account.version);
    const id = startBulk(orm, "linked", undefined, undefined, versions);
    await processBulk(orm, id, () => { throw new RequestError(423, "Locked"); });
    expect(bulkState(orm).run).toMatchObject({ accountIds: ["user"], status: "paused" });
    orm.insert(accounts).values({ id: "other", nodeId: "other", login: "beta" }).run();
    orm.update(credentials).set({ accountId: "other" }).run();
    expect(() => resumeBulk(orm, id)).toThrow(/no longer connected/);
    expect(bulkState(orm).run).toMatchObject({ id, status: "paused", processed: 0 });
    cancelBulk(orm, id);
    expect(() => startBulk(orm, "connections", undefined, ["user"], versions)).toThrow(/Review/);
    expect(bulkState(orm).run).toMatchObject({ id, status: "cancelled" });
  } finally { client.close(); }
});

test("skips unchanged bulk repositories with no repository requests after one listing", async () => {
  const { orm, client, key } = seed();
  const original = globalThis.fetch;
  try {
    const repos: RemoteRepository[] = [];
    for (let index = 1; index <= 5; index++) {
      const id = index === 1 ? "local" : `repo-${index}`;
      const metadata: RemoteRepository = {
        nodeId: `node-${index}`, name: `test-${index}`, fullName: `alpha/test-${index}`, owner: "alpha",
        visibility: "private", webUrl: `https://github.com/alpha/test-${index}`, archived: false, fork: false,
        defaultBranch: "main", githubCreatedAt: "2025-01-01T00:00:00.000Z",
        githubUpdatedAt: "2026-01-01T00:00:00.000Z", githubPushedAt: "2026-01-01T00:00:00.000Z", description: null,
      };
      repos.push(metadata);
      if (index > 1) {
        orm.insert(repositories).values({ id, ...metadata }).run();
        orm.insert(repositoryCredentials).values({ credentialId: "preferred", repositoryId: id,
          access: "available", checkedAt: "2026-01-01" }).run();
      } else {
        orm.update(repositories).set(metadata).where(eq(repositories.id, "local")).run();
      }
    }
    for (const metadata of repos) {
      const id = metadata.nodeId === "node-1" ? "local" : `repo-${metadata.nodeId.split("-")[1]}`;
      await syncRepository(orm, id, key, {
        repository: async () => metadata,
        latestCommit: async () => ({ ...commit, url: `${metadata.webUrl}/commit/${sha}` }),
        contents: async () => [], languages: async () => [],
      });
    }
    orm.insert(accounts).values({ id: "other", nodeId: "other", login: "beta" }).run();
    orm.update(credentials).set({ accountId: "other" }).where(eq(credentials.id, "alternate")).run();
    let lists = 0;
    let repositoryRequests = 0;
    globalThis.fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/user/repos") {
        lists++;
        return Response.json(repos.map(metadata => ({
          node_id: metadata.nodeId, name: metadata.name, full_name: metadata.fullName, owner: { login: metadata.owner },
          html_url: metadata.webUrl, description: metadata.description, visibility: metadata.visibility,
          archived: metadata.archived, fork: metadata.fork, default_branch: metadata.defaultBranch,
          created_at: metadata.githubCreatedAt, updated_at: metadata.githubUpdatedAt, pushed_at: metadata.githubPushedAt,
        })));
      }
      if (url.pathname.startsWith("/repos/")) repositoryRequests++;
      return Response.json({}, { status: 404 });
    };
    const preview = syncSelection(syncAccounts(orm), ["user"]);
    const runId = startBulk(orm, "linked", undefined, ["user"], preview.accounts.map(account => account.version));
    await processBulk(orm, runId, () => { throw new RequestError(423, "Locked"); });
    expect(bulkState(orm).run).toMatchObject({ accountIds: ["user"], status: "paused" });
    resumeBulk(orm, runId);
    await processBulk(orm, runId, key);
    expect(lists).toBe(1);
    expect(repositoryRequests).toBe(0);
    expect(orm.select().from(bulkResults).all()).toHaveLength(5);
    expect(bulkState(orm).report.counts).toMatchObject({ unchanged: 5, refreshed: 0 });
    expect(orm.select().from(bulkResults).all()).toSatisfy((rows: Array<{ status: string; message: string }>) =>
      rows.every(row => row.status === "complete" && row.message === "No changes since the last sync."));
  } finally {
    globalThis.fetch = original;
    client.close();
  }
});

test("thorough connections bulk sync fetches and scans every repository", async () => {
  const { orm, client, key } = seed();
  const original = globalThis.fetch;
  try {
    const metadata = { ...initial, githubUpdatedAt: "2026-01-01T00:00:00Z" };
    const remote = {
      repository: async () => metadata,
      latestCommit: async () => commit,
      contents: async () => [], languages: async () => [],
    };
    expect((await syncRepository(orm, "local", key, remote)).status).toBe("complete");
    let repositoryRequests = 0;
    let commitRequests = 0;
    let contentsRequests = 0;
    globalThis.fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/user/repos") {
        return Response.json([{
          node_id: "stable", name: "test", full_name: "alpha/test", owner: { login: "alpha" },
          html_url: initial.webUrl, description: null, visibility: "private", archived: false, fork: false,
          default_branch: "main", created_at: "2025-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z", pushed_at: null,
        }]);
      }
      if (url.pathname === "/repos/alpha/test") {
        repositoryRequests++;
        return Response.json({
          node_id: "stable", name: "test", full_name: "alpha/test", owner: { login: "alpha" },
          html_url: initial.webUrl, description: null, visibility: "private", archived: false, fork: false,
          default_branch: "main", created_at: "2025-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z", pushed_at: null,
        });
      }
      if (url.pathname === "/repos/alpha/test/commits") {
        commitRequests++;
        return Response.json([{ sha, html_url: `${initial.webUrl}/commit/${sha}`,
          commit: { message: "Fixture commit", committer: { date: null } } }]);
      }
      if (url.pathname === "/repos/alpha/test/contents") {
        contentsRequests++;
        return Response.json([]);
      }
      if (url.pathname === "/repos/alpha/test/languages") return Response.json({ Go: 100 });
      return Response.json({}, { status: 404 });
    };
    const runId = startBulk(orm, "connections-full");
    await processBulk(orm, runId, key);
    expect(bulkState(orm).run).toMatchObject({ mode: "connections-full", status: "completed" });
    expect(repositoryRequests).toBe(1);
    expect(commitRequests).toBe(1);
    expect(contentsRequests).toBeGreaterThan(0);
    expect(orm.select().from(bulkResults).all()).toMatchObject([
      { status: "complete", message: "Repository refreshed." },
    ]);
  } finally {
    globalThis.fetch = original;
    client.close();
  }
});

test("reports an interrupted bulk run without writing it", () => {
  const { orm, client } = seed();
  try {
    const id = startBulk(orm, "selected", ["local"]);
    orm.update(bulkRuns).set({ runnerPid: 2_147_483_647 }).run();
    expect(bulkState(orm).run).toMatchObject({ id, status: "paused", pauseReason: "interrupted" });
    expect(orm.select().from(bulkRuns).get()).toMatchObject({ status: "running", runnerPid: 2_147_483_647 });
    resumeBulk(orm, id);
    expect(orm.select().from(bulkRuns).get()).toMatchObject({ status: "running", runnerPid: process.pid });
  } finally { client.close(); }
});

test("keeps locked bulk work pending and blocks another run until cancellation", async () => {
  const { orm, client } = seed();
  try {
    const id = startBulk(orm, "selected", ["local"]);
    await processBulk(orm, id, () => { throw new RequestError(423, "Different error wording"); });
    expect(bulkState(orm)).toMatchObject({
      run: { id, status: "paused", pauseReason: "vault-locked", total: 1, processed: 0 },
      summary: [],
    });
    expect(() => startBulk(orm, "linked")).toThrow("unfinished work");
    cancelBulk(orm, id);
    expect(bulkState(orm).run).toMatchObject({ status: "cancelled", processed: 0 });
  } finally { client.close(); }
});

test("names a short cause for every sync failure code", () => {
  const codes: SyncFailureCode[] = ["auth", "permission", "unavailable", "conflict", "rate-limit", "timeout",
    "offline", "upstream", "invalid-response", "empty", "vault-locked", "access-review", "scan-partial", "local-error"];
  for (const code of codes) {
    const cause = syncFailureCause(code);
    expect(cause).toMatch(/^[A-Z].*\.$/);
    expect(cause!.length).toBeLessThanOrEqual(60);
  }
  expect(syncFailureCause(null)).toBeUndefined();
  expect(syncFailureCause(undefined)).toBeUndefined();
});
