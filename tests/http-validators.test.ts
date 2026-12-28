import { expect, test, vi } from "vitest";
import { GitHubClient, type SnapshotCache, type SnapshotValidator } from "../src/server/github/client";
import { fixtureRepository } from "./support/github";

const repo = { owner: "test-org", name: "test" };

test("reuses verified 304 snapshots and refetches an unverified conditional response", async () => {
  let saved: SnapshotValidator | undefined;
  const cache: SnapshotCache = {
    read: (endpoint, representation) => saved?.endpoint === endpoint && saved.representation === representation ? saved : undefined,
    stage: value => { saved = value; },
  };
  const received: Array<string | null> = [];
  const etag = '"fixture"';
  let forced = false;
  const client = new GitHubClient(async (_url, init) => {
    expect(init?.method).toBe("GET");
    const header = new Headers(init?.headers).get("if-none-match");
    received.push(header);
    if (header === etag || forced) { forced = false; return new Response(null, { status: 304 }); }
    return Response.json({ ...fixtureRepository, discarded_field: "ignore" }, { headers: { etag } });
  });
  const fresh = await client.repository("fixture", repo, cache);
  expect(saved?.snapshot).not.toHaveProperty("discarded_field");
  await expect(client.repository("fixture", repo, cache)).resolves.toEqual(fresh);
  saved = { ...saved!, snapshot: { malformed: true } };
  forced = true;
  await expect(client.repository("fixture", repo, cache)).resolves.toEqual(fresh);
  expect(received).toEqual([null, etag, null, null]);
});

test("backs off a bounded number of times for transient failures", async () => {
  let calls = 0;
  const delays: number[] = [];
  const client = new GitHubClient(async () => ++calls < 3
    ? new Response(null, { status: 503 }) : Response.json(fixtureRepository), 1000, async delay => { delays.push(delay); });
  await expect(client.repository("fixture", repo)).resolves.toMatchObject({ nodeId: fixtureRepository.node_id });
  expect(delays).toEqual([150, 300]);
  expect(calls).toBe(3);
});

test("defers the affected credential until the documented retry interval without throttling another token", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
  try {
    const mock = vi.fn(async (_url: URL | RequestInfo, init?: RequestInit) => {
      if (new Headers(init?.headers).get("authorization") === "Bearer limited") {
        return new Response(null, { status: 429, headers: { "retry-after": "5" } });
      }
      return Response.json(fixtureRepository);
    });
    const client = new GitHubClient(mock);
    const retryAt = Date.now() + 5000;
    await expect(client.repository("limited", repo)).rejects.toMatchObject({ code: "rate-limit", retryAt });
    await expect(client.repository("limited", repo)).rejects.toMatchObject({ code: "rate-limit", retryAt });
    await expect(client.repository("another", repo)).resolves.toMatchObject({ nodeId: fixtureRepository.node_id });
    expect(mock).toHaveBeenCalledTimes(2);
    vi.setSystemTime(retryAt + 1);
    await expect(client.repository("limited", repo)).rejects.toMatchObject({ code: "rate-limit" });
    expect(mock).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});

test("waits for the later GitHub reset and falls back to one minute without retry headers", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
  try {
    const reset = Date.now() + 90_000;
    const mock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 403, headers: {
        "retry-after": "5", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset / 1000),
      } }))
      .mockResolvedValueOnce(Response.json({ message: "Secondary rate limit" }, { status: 403 }));
    const client = new GitHubClient(mock);
    await expect(client.repository("primary", repo)).rejects.toMatchObject({ retryAt: reset });
    await expect(client.repository("secondary", repo)).rejects.toMatchObject({ retryAt: Date.now() + 60_000 });
    vi.setSystemTime(reset - 1);
    await expect(client.repository("primary", repo)).rejects.toMatchObject({ retryAt: reset });
    expect(mock).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});
