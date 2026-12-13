import { expect, test } from "vitest";
import { GitHubClient, type ContentEntry, type RepositoryContents } from "../src/server/github/client";
import { detectorVersion, reusableDetection, scanStack } from "../src/server/github/detector";

const sha = "a".repeat(40);
const repo = { owner: "fixture", name: "multi" };
const packageBody = JSON.stringify({ dependencies: { next: "16", react: "19" } });
const composerBody = JSON.stringify({ require: { "laravel/framework": "^13" } });
function marker(path: string, size = 10, type = "file"): ContentEntry {
  return { path, name: path.split("/").at(-1)!, size, type };
}
function payload(text: string) { return { text, size: Buffer.byteLength(text) }; }

test("classifies practical manifest and marker signals at one SHA in a bounded monorepo", async () => {
  const files: Record<string, RepositoryContents> = {
    "": [marker("package.json", packageBody.length), marker("tsconfig.json"), marker("go.mod"),
      marker("pyproject.toml"), marker("foundry.toml"), marker(".env"), marker("apps", 0, "dir"), marker("packages", 0, "dir")],
    "package.json": payload(packageBody),
    apps: [marker("apps/dashboard", 0, "dir"), marker("apps/service", 0, "dir")],
    "apps/dashboard": [marker("apps/dashboard/package.json", packageBody.length)],
    "apps/dashboard/package.json": payload(packageBody),
    "apps/service": [marker("apps/service/composer.json", composerBody.length)],
    "apps/service/composer.json": payload(composerBody),
    packages: [marker("packages/shared", 0, "dir"), marker("packages/tools", 0, "dir")],
    "packages/shared": [],
    "packages/tools": [marker("packages/tools/Cargo.toml")],
  };
  const visited: string[] = [];
  const { detection } = await scanStack({
    async contents(_token, _repository, ref, path) { expect(ref).toBe(sha); visited.push(path); return files[path]; },
    async languages() { throw new Error("Language fallback is unnecessary"); },
  }, "fixture", repo, sha);
  expect(detection).toMatchObject({
    primary: "Next.js", status: "complete", sourceSha: sha, version: detectorVersion,
    tags: ["Next.js", "Laravel", "React", "Solidity", "Rust", "Go", "Python", "TypeScript", "JavaScript", "PHP"],
  });
  expect(visited).toEqual(["", "package.json", "apps", "apps/dashboard", "apps/dashboard/package.json",
    "apps/service", "apps/service/composer.json", "packages", "packages/shared", "packages/tools"]);
  expect(reusableDetection(detection, sha)).toBe(true);
  expect(reusableDetection({ ...detection, version: detectorVersion + 1 }, sha)).toBe(false);
  expect(reusableDetection({ ...detection, status: "partial" }, sha)).toBe(false);
});

test("uses a lower-confidence fallback and marks malformed or oversized evidence partial", async () => {
  const visits: string[] = [];
  const { detection } = await scanStack({
    async contents(_token, _repository, _ref, path) {
      visits.push(path);
      if (!path) return [marker("package.json", 1_000_000), marker("composer.json", 1)];
      if (path === "composer.json") return { text: "{", size: 1 };
      return [];
    },
    async languages() { return ["Python", "Unknown"]; },
  }, "fixture", repo, sha);
  expect(visits).toEqual(["", "composer.json"]);
  expect(detection).toMatchObject({
    status: "partial", primary: "Python",
    evidence: [{ path: "GitHub languages", tag: "Python", signal: "Lower-confidence language inventory" }],
  });
});

test("reads at most three child projects in each workspace directory", async () => {
  const names = ["alpha", "beta", "gamma", "delta", "epsilon"];
  const visited: string[] = [];
  const { detection } = await scanStack({
    async contents(_token, _repository, _ref, path) {
      visited.push(path);
      if (!path) return [marker("apps", 0, "dir")];
      if (path === "apps") return names.map(name => marker(`apps/${name}`, 0, "dir"));
      return [];
    },
    async languages() { return ["Go"]; },
  }, "fixture", repo, sha);
  expect(visited).toEqual(["", "apps", "apps/alpha", "apps/beta", "apps/delta"]);
  expect(detection).toMatchObject({ status: "complete", primary: "Go" });
});

test("the client rejects arbitrary evidence paths and requests the verified SHA for allowed files", async () => {
  const body = Buffer.from(packageBody);
  const requests: string[] = [];
  const client = new GitHubClient(async url => {
    requests.push(String(url));
    return Response.json({ type: "file", path: "package.json", size: body.length, encoding: "base64", content: body.toString("base64") });
  });
  await expect(client.contents("fixture", repo, "main", "package.json")).rejects.toMatchObject({ code: "invalid-response" });
  for (const path of [".env", "apps/site/.env", "apps/site/nested/package.json", "apps/../package.json"]) {
    await expect(client.contents("fixture", repo, sha, path)).rejects.toMatchObject({ code: "invalid-response" });
  }
  await expect(client.contents("fixture", repo, sha, "package.json")).resolves.toEqual(payload(packageBody));
  expect(requests).toEqual([`https://api.github.com/repos/fixture/multi/contents/package.json?ref=${sha}`]);
});
