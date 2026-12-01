import { expect, test } from "vitest";
import { effectiveStack, normalizeTag, rankTags, type Detection } from "../src/lib/stack";
import { openDatabase } from "../src/server/db";
import { detections, repositories } from "../src/server/db/schema";
import { stackAction, stackRecords } from "../src/server/stack";

test("normalizes tags and gives framework matches precedence over languages", () => {
  expect(normalizeTag("next JS")).toBe("Next.js");
  expect(normalizeTag("TS")).toBe("TypeScript");
  expect(rankTags(["Python", "TypeScript", "Next.js", "Python"])).toEqual(["Next.js", "Python", "TypeScript"]);
});

test("manual precedence preserves the visible primary and reset restores detection", () => {
  const { client, orm } = openDatabase(":memory:");
  try {
    const repositoryId = "test";
    orm.insert(repositories).values({ id: repositoryId, nodeId: "stable", name: "test", fullName: "alpha/test",
      owner: "alpha", visibility: "private", webUrl: "https://github.com/alpha/test", archived: false, fork: false,
      defaultBranch: "main", githubCreatedAt: "2025-01-01" }).run();
    const detection: Detection = { primary: "Next.js", tags: ["Next.js", "TypeScript"], evidence: [],
      sourceSha: "a".repeat(40), version: 1, checkedAt: "2026-01-01", status: "complete" };
    orm.insert(detections).values({ repositoryId, ...detection }).run();
    stackAction(orm, { action: "save", repositoryId, primary: "Go", additions: "js, golang", suppressions: "ts, Go" });
    const effective = () => {
      const state = stackRecords(repositoryId, orm);
      return effectiveStack(state.detected.get(repositoryId), state.overrides.get(repositoryId));
    };
    expect(effective()).toEqual({ primary: "Go", tags: ["Next.js", "Go", "JavaScript"] });
    stackAction(orm, { action: "reset", repositoryId });
    expect(effective()).toEqual({ primary: "Next.js", tags: ["Next.js", "TypeScript"] });
  } finally { client.close(); }
});
