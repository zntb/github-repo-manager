import { expect, test } from "vitest";
import { GitHubClient } from "../src/server/github/client";
import { fixtureTransport } from "./support/fixture-transport";
import { fixtureRepository } from "./support/github";

test("validates stable account identity and checks the configured GET listing", async () => {
  const client = new GitHubClient(fixtureTransport({
    "GET https://api.github.com/user": (request) => {
      expect(request.headers.get("authorization")).toBe("Bearer fixture-token");
      expect(request.headers.get("x-github-api-version")).toBe("2026-03-10");
      return Response.json({ node_id: "stable-user", login: "test-user" });
    },
    "GET https://api.github.com/orgs/test-org/repos?per_page=1&page=1": () =>
      Response.json([fixtureRepository]),
  }));
  await expect(client.user("fixture-token")).resolves.toMatchObject({ nodeId: "stable-user", login: "test-user" });
  await expect(client.checkDiscovery("fixture-token", "organization", "test-org")).resolves.toEqual({ observed: 1 });
});

test("rejects malformed identities and redirects before a second request", async () => {
  let count = 0;
  for (const location of ["https://other.example/user", "https://api.github.com/authorizations"]) {
    const client = new GitHubClient(async () => {
      count++;
      return new Response(null, { status: 302, headers: { location } });
    });
    await expect(client.user("fixture-token")).rejects.toMatchObject({ code: "invalid-response" });
  }
  expect(count).toBe(2);
  const client = new GitHubClient(async () => Response.json({ node_id: 123 }));
  await expect(client.user("fixture-token")).rejects.toMatchObject({ code: "invalid-response" });
});

test("accepts a buffer token and sends it in the authorization header", async () => {
  let header: string | null = null;
  const client = new GitHubClient(async (_input, init) => {
    header = new Headers(init?.headers).get("authorization");
    return Response.json({ node_id: "stable-user", login: "test-user" });
  });
  await expect(client.user(Buffer.from("fixture-token"))).resolves.toMatchObject({ login: "test-user" });
  expect(header).toBe("Bearer fixture-token");
});

test("rejects a repository response with an empty default branch", async () => {
  const locator = { owner: "test", name: "fixture" };
  for (const defaultBranch of ["", "x".repeat(1025)]) {
    const client = new GitHubClient(async () => Response.json({ ...fixtureRepository, default_branch: defaultBranch }));
    await expect(client.repository("fixture-token", locator)).rejects.toMatchObject({ code: "invalid-response" });
  }
  const client = new GitHubClient(async () => Response.json(fixtureRepository));
  await expect(client.repository("fixture-token", locator)).resolves.toMatchObject({ defaultBranch: "main" });
});

test("refetches a cached fork snapshot that has no parent", async () => {
  let conditional: string | null = null;
  const client = new GitHubClient(async (_input, init) => {
    conditional = new Headers(init?.headers).get("if-none-match");
    return Response.json({ ...fixtureRepository, fork: true,
      parent: { full_name: "upstream/original", html_url: "https://github.com/upstream/original" } },
    { headers: { etag: '"updated"' } });
  });
  const staged: unknown[] = [];
  const cache = {
    read: () => ({ endpoint: "/repos/test-org/test", representation: "2026-03-10|application/vnd.github+json|",
      etag: '"old"', snapshot: { ...fixtureRepository, fork: true } }),
    stage: (entry: { snapshot: unknown }) => staged.push(entry.snapshot),
  };
  await expect(client.repository("fixture-token", { owner: "test-org", name: "test" }, cache)).resolves
    .toMatchObject({ forkParent: { fullName: "upstream/original" } });
  expect(conditional).toBeNull();
  expect(staged).toMatchObject([{ parent: { full_name: "upstream/original" } }]);
});

test("reads archived state and the fork parent of a forked repository", async () => {
  const parent = { full_name: "upstream/original", html_url: "https://github.com/upstream/original" };
  const client = new GitHubClient(async () => Response.json({
    ...fixtureRepository, archived: true, fork: true, parent,
  }));
  await expect(client.repository("fixture-token", { owner: "test-org", name: "test" })).resolves.toMatchObject({
    archived: true, fork: true, forkParent: { fullName: "upstream/original", webUrl: parent.html_url },
  });
  const listing = new GitHubClient(async () => Response.json([{
    ...fixtureRepository, archived: false, fork: true, parent,
  }]));
  await expect(listing.list("fixture-token", "personal", "test-org", 1)).resolves.toMatchObject({
    repositories: [{ forkParent: { fullName: "upstream/original" } }],
  });
});

test("ignores parent data on non-forks and rejects an invalid fork parent", async () => {
  const parent = { full_name: "upstream/original", html_url: "https://github.com/upstream/original" };
  const nonFork = new GitHubClient(async () => Response.json({
    ...fixtureRepository, fork: false, parent,
  }));
  await expect(nonFork.repository("fixture-token", { owner: "test-org", name: "test" })).resolves
    .toMatchObject({ forkParent: null });
  const noParent = new GitHubClient(async () => Response.json({ ...fixtureRepository, fork: true, parent: null }));
  await expect(noParent.repository("fixture-token", { owner: "test-org", name: "test" })).resolves
    .toMatchObject({ forkParent: null });
  for (const invalid of [
    { full_name: "upstream/original", html_url: "https://other.example/upstream/original" },
    { full_name: "different/repository", html_url: "https://github.com/upstream/original" },
  ]) {
    const client = new GitHubClient(async () => Response.json({ ...fixtureRepository, fork: true, parent: invalid }));
    await expect(client.repository("fixture-token", { owner: "test-org", name: "test" }))
      .rejects.toMatchObject({ code: "invalid-response" });
  }
});

test("timeouts and HTTP failures expose only sanitized outcomes", async () => {
  const slow = new GitHubClient(async (_input, init) => {
    await new Promise<void>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    });
    return Response.json(null);
  }, 10);
  await expect(slow.user("fixture-token")).rejects.toMatchObject({ code: "timeout" });
  const denied = new GitHubClient(async () => Response.json({ message: "fixture-token" }, { status: 403 }));
  await expect(denied.user("fixture-token")).rejects.toMatchObject({
    code: "permission",
    message: expect.not.stringContaining("fixture-token"),
  });
});
