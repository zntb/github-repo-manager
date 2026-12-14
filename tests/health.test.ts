import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { catalogueCheck, summarizeCheck } from "../src/server/db/health";

test("summarizes the quick check rows", () => {
  expect(summarizeCheck([{ quick_check: "ok" }])).toEqual({ ok: true });
  expect(summarizeCheck([])).toEqual({ ok: false, detail: "The check returned no result." });
  expect(summarizeCheck([{ quick_check: "row 4 missing from index ix" }]))
    .toEqual({ ok: false, detail: "row 4 missing from index ix" });
  expect(summarizeCheck([{ quick_check: "first" }, { quick_check: "second" }, { quick_check: "third" },
    { quick_check: "fourth" }]))
    .toEqual({ ok: false, detail: "first; second; third" });
});

test("an in-memory catalogue skips the file check", () => {
  const { client } = openDatabase(":memory:");
  client.close();
  expect(catalogueCheck()).toBeUndefined();
});

test("a healthy catalogue passes the startup check", async () => {
  const directory = await mkdtemp(join(tmpdir(), "repo-manager-health-"));
  const path = join(directory, "catalogue.sqlite3");
  try {
    const { client } = openDatabase(path);
    client.close();
    expect(catalogueCheck()).toEqual({ ok: true });
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
});
