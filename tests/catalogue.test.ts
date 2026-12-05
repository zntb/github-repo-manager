import { expect, test } from "vitest";
import { filterCatalogue, groupCatalogue, readFilters, sortFields, type CatalogueEntry, type SortField } from "../src/lib/catalogue";

function entry(id: string, overrides: Partial<CatalogueEntry> = {}): CatalogueEntry {
  return {
    id, nodeId: id, name: "same", fullName: `alpha/${id}`, owner: "alpha", description: null,
    visibility: "private", webUrl: `https://github.com/alpha/${id}`, archived: false, fork: false,
    defaultBranch: "main", githubCreatedAt: "2025-01-01", githubUpdatedAt: "2025-01-01", githubPushedAt: null,
    localEditedAt: null, primary: "Go", tags: ["Go"], access: "observed", syncStatus: "never",
    lastCompleteSyncAt: null, accounts: [{ id: "local", login: "alpha" }], ...overrides,
  };
}

for (const sort of Object.keys(sortFields) as SortField[]) {
  test(`sorts ${sort} both ways with stable ties and nulls last`, () => {
    const rows = [
      entry("d", { name: "wide", githubCreatedAt: "2025-02-01", githubUpdatedAt: "2025-02-01", primary: "Rust" }),
      entry("b"), entry("a"),
    ];
    if (sort === "modified") rows.push(entry("c", { githubUpdatedAt: null, githubPushedAt: "2026-01-01" }));
    const ids = (direction: string) => filterCatalogue(rows, readFilters({ sort, direction })).map(row => row.id);
    expect(ids("asc")).toEqual(sort === "modified" ? ["a", "b", "d", "c"] : ["a", "b", "d"]);
    expect(ids("desc")).toEqual(sort === "modified" ? ["d", "a", "b", "c"] : ["d", "a", "b"]);
  });
}

test("combines local search and filters and groups by the effective stack", () => {
  const rows = [
    entry("go", { description: "Service A" }),
    entry("rust", { description: "Service B", primary: "Rust", tags: ["Rust", "Go"] }),
    entry("other", { description: "Service C", visibility: "public", owner: "beta", accounts: [] }),
  ];
  const found = filterCatalogue(rows, readFilters({ search: "SERVICE", owner: "alpha", visibility: "private", stack: "Go", account: "local" }));
  expect([...groupCatalogue(found)].map(([stack, values]) => [stack, values.map(value => value.id)]))
    .toEqual([["Go", ["go"]], ["Rust", ["rust"]]]);
});

test("combines operational filters and measures freshness from the last complete sync", () => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  const rows = [
    entry("recent", { syncStatus: "partial", lastCompleteSyncAt: "2026-11-28T12:00:00Z" }),
    entry("stale", { syncStatus: "partial", lastCompleteSyncAt: "2026-11-28T11:59:59Z" }),
    entry("never", { syncStatus: "partial", access: "unconfirmed" }),
    entry("local", { syncStatus: "failed", access: "local", accounts: [] }),
    entry("review", { access: "review", syncStatus: "failed" }),
    entry("deferred", { syncStatus: "deferred" }),
    entry("complete", { syncStatus: "complete", lastCompleteSyncAt: "2026-12-05T10:00:00Z" }),
    entry("new"),
    entry("failed", { syncStatus: "failed", access: "unconfirmed" }),
  ];
  const ids = (params: Parameters<typeof readFilters>[0]) =>
    filterCatalogue(rows, readFilters(params), now).map(row => row.id);
  expect(ids({ view: "attention" })).toEqual(["deferred", "failed", "never", "recent", "review", "stale"]);
  expect(ids({ view: "attention", sync: "partial", access: "observed", freshness: "recent" })).toEqual(["recent"]);
  expect(ids({ sync: "partial", freshness: "stale" })).toEqual(["stale"]);
  expect(ids({ freshness: "never", access: "review" })).toEqual(["review"]);
  expect(ids({ access: "local" })).toEqual(["local"]);
  expect(ids({ view: "attention", access: "local" })).toEqual([]);
  expect(ids({ sync: "never" })).toEqual(["new"]);
  expect(readFilters({ sync: "constructor", access: ["observed", "local"], freshness: "yesterday", view: "unknown" }))
    .toMatchObject({ sync: "", access: "", freshness: "", attention: false });
});
