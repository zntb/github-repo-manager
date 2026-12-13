import { expect, test } from "vitest";
import type { CatalogueEntry } from "../src/lib/catalogue";
import { catalogueCsv, catalogueExportRows, csvCell } from "../src/server/catalogue-export";

const entry: CatalogueEntry = {
  id: "local", nodeId: "stable", name: "core", fullName: "alpha/core", owner: "alpha",
  visibility: "private", webUrl: "https://github.com/alpha/core", archived: false, fork: false,
  defaultBranch: "main", githubCreatedAt: "2025-01-01T10:00:00.000Z", githubUpdatedAt: "2026-12-08T09:00:00.000Z",
  githubPushedAt: null, description: "Fixture, with \"quotes\"", localEditedAt: null, primary: "Next.js",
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
