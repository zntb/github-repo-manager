import { expect, test } from "vitest";
import type { CatalogueEntry } from "../src/lib/catalogue";
import { openDatabase } from "../src/server/db";
import { notes, repositories } from "../src/server/db/schema";
import { catalogueCsv, catalogueExportPreview, catalogueExportRows, catalogueNoteCounts, csvCell } from "../src/server/catalogue-export";

const entry: CatalogueEntry = {
  id: "local", nodeId: "stable", name: "core", fullName: "alpha/core", owner: "alpha",
  visibility: "private", webUrl: "https://github.com/alpha/core", archived: false, fork: false,
  defaultBranch: "main", githubCreatedAt: "2025-01-01T10:00:00.000Z", githubUpdatedAt: "2026-12-08T09:00:00.000Z",
  githubPushedAt: null, description: "Fixture, with \"quotes\"", localEditedAt: null, localRevision: 1, primary: "Next.js",
  tags: ["Next.js", "TypeScript"], favorite: true, personalTags: ["work stuff"],
  access: "observed", syncStatus: "complete", lastCompleteSyncAt: "2026-12-09T08:00:00.000Z",
  latestSync: { repositoryId: "local", status: "complete", message: "Synced.", attemptedAt: "2026-12-09T08:00:00.000Z" },
  accounts: [],
};

test("export rows carry the catalogue fields without secrets", () => {
  const rows = catalogueExportRows([entry], new Map([["local", 3]]));
  expect(rows).toEqual([{
    fullName: "alpha/core", owner: "alpha", visibility: "private", primaryStack: "Next.js",
    stacks: "Next.js, TypeScript", personalTags: "work stuff", favorite: "yes", githubAccess: "Access observed",
    syncStatus: "Complete", lastSyncAttempt: "2026-12-09T08:00:00.000Z",
    lastCompleteSync: "2026-12-09T08:00:00.000Z", createdOnGitHub: "2025-01-01T10:00:00.000Z",
    modifiedOnGitHub: "2026-12-08T09:00:00.000Z", notes: "3",
  }]);
  expect(Object.keys(rows[0])).not.toContain("description");
});

test("the preview counts each visibility and detects changes even when counts stay the same", () => {
  const entries: CatalogueEntry[] = [entry, { ...entry, id: "two", visibility: "internal" },
    { ...entry, id: "three", visibility: "public" }];
  const preview = catalogueExportPreview(entries);
  expect(preview).toEqual({ total: 3, privateCount: 1, internalCount: 1, publicCount: 1, version: expect.any(String) });
  expect(catalogueExportPreview([...entries])).toEqual(preview);
  for (const change of [{ id: "replacement" }, { fullName: "alpha/renamed" }, { personalTags: ["new"] }]) {
    expect(catalogueExportPreview([{ ...entry, ...change }, ...entries.slice(1)]).version).not.toBe(preview.version);
  }
});

test("privacy choices work independently and keep CSV headers aligned for empty exports", () => {
  const entries: CatalogueEntry[] = [entry, { ...entry, id: "two", visibility: "internal" },
    { ...entry, id: "three", visibility: "public", primary: "=cmd" }];
  const publicRows = catalogueExportRows(entries, new Map(), { publicOnly: true });
  expect(publicRows).toMatchObject([{ visibility: "public", personalTags: "work stuff" }]);
  const options = { excludePersonalTags: true };
  const untagged = catalogueExportRows(entries, new Map(), options);
  expect(untagged).toHaveLength(3);
  for (const row of untagged) expect(row).not.toHaveProperty("personalTags");
  const csv = catalogueCsv(untagged, options);
  expect(csv).not.toContain("work stuff");
  expect(csv).toContain("Stack tags,Favorite");
  expect(csv).toContain("public,'=cmd,\"Next.js, TypeScript\",yes");
  expect(catalogueCsv([], options)).toBe(csv.split("\r\n")[0] + "\r\n");
  expect(catalogueExportRows([entry], new Map(), { publicOnly: true })).toEqual([]);
});

test("counts notes per repository and uses zero for rows without notes", () => {
  const { client, orm } = openDatabase(":memory:");
  try {
    for (const id of ["local", "other"]) {
      orm.insert(repositories).values({
        id, nodeId: `node-${id}`, name: id, fullName: `alpha/${id}`, owner: "alpha", visibility: "private",
        webUrl: `https://github.com/alpha/${id}`, archived: false, fork: false, defaultBranch: "main",
        githubCreatedAt: "2025-01-01",
      }).run();
    }
    for (const [id, repositoryId] of [["one", "local"], ["two", "local"]] as const) {
      orm.insert(notes).values({ id, repositoryId, title: id, body: "Body", createdAt: "2026-01-01", updatedAt: "2026-01-01" }).run();
    }
    const counts = catalogueNoteCounts(orm);
    expect(counts.get("local")).toBe(2);
    expect(counts.get("other")).toBeUndefined();
    const rows = catalogueExportRows([entry, { ...entry, id: "other", fullName: "alpha/other" }], counts);
    expect(rows.map(row => row.notes)).toEqual(["2", "0"]);
  } finally { client.close(); }
});

test("csv output quotes separators and blocks leading formulas", () => {
  expect(csvCell("plain")).toBe("plain");
  expect(csvCell("two, parts")).toBe("\"two, parts\"");
  expect(csvCell("say \"hi\"")).toBe("\"say \"\"hi\"\"\"");
  expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
  expect(csvCell("@owner")).toBe("'@owner");
  const csv = catalogueCsv(catalogueExportRows([{ ...entry, primary: "=cmd" }], new Map()));
  const [header, row] = csv.trimEnd().split("\r\n");
  expect(header.startsWith("Repository,Owner,Visibility,Primary stack")).toBe(true);
  expect(row).toContain("'=cmd");
  expect(row).toContain("alpha/core,alpha,private");
  expect(csv.endsWith("\r\n")).toBe(true);
});
