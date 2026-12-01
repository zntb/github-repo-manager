import { expect, test } from "vitest";
import { filterCatalogue, groupCatalogue, readFilters, sortFields, type CatalogueEntry, type SortField } from "../src/lib/catalogue";

function entry(id: string, overrides: Partial<CatalogueEntry> = {}): CatalogueEntry {
  return {
    id, nodeId: id, name: "same", fullName: `alpha/${id}`, owner: "alpha", description: null,
    visibility: "private", webUrl: `https://github.com/alpha/${id}`, archived: false, fork: false,
    defaultBranch: "main", githubCreatedAt: "2025-01-01", githubUpdatedAt: "2025-01-01", githubPushedAt: null,
    localEditedAt: null, primary: "Go", tags: ["Go"], access: "Local only", syncStatus: "Never synced",
    accounts: [{ id: "local", login: "alpha" }], ...overrides,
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
