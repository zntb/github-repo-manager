import type { RemoteRepository } from "./repository";

export interface CatalogueEntry extends RemoteRepository {
  id: string;
  localEditedAt: string | null;
  primary: string;
  tags: string[];
  access: string;
  syncStatus: string;
  accounts: Array<{ id: string; login: string }>;
}

export const sortFields = {
  name: "Repository name",
  created: "GitHub creation date",
  stack: "Primary stack",
  modified: "Modified",
} as const;
export type SortField = keyof typeof sortFields;

export interface CatalogueFilters {
  search: string;
  account: string;
  owner: string;
  visibility: string;
  stack: string;
  sort: SortField;
  direction: "asc" | "desc";
  group: boolean;
}

export function readFilters(input: Record<string, string | string[] | undefined>): CatalogueFilters {
  function value(key: string) { const field = input[key]; return typeof field === "string" ? field : ""; }
  const sort = value("sort");
  return {
    search: value("search").slice(0, 256).trim(),
    account: value("account"),
    owner: value("owner"),
    visibility: value("visibility"),
    stack: value("stack"),
    sort: Object.hasOwn(sortFields, sort) ? sort as SortField : "name",
    direction: value("direction") === "desc" ? "desc" : "asc",
    group: value("group") === "true",
  };
}

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const fields = { name: "name", created: "githubCreatedAt", stack: "primary", modified: "githubUpdatedAt" } as const;

export function filterCatalogue(entries: CatalogueEntry[], filters: CatalogueFilters) {
  const search = filters.search.toLowerCase();
  return entries.filter((entry) => (
    (!filters.account || entry.accounts.some(account => account.id === filters.account)) &&
    (!filters.owner || entry.owner === filters.owner) &&
    (!filters.visibility || entry.visibility === filters.visibility) &&
    (!filters.stack || entry.primary === filters.stack || entry.tags.includes(filters.stack)) &&
    (!search || [entry.fullName, entry.description ?? "", entry.primary, ...entry.tags].some(
      value => value.toLowerCase().includes(search),
    ))
  )).sort((a, b) => {
    const field = fields[filters.sort];
    const left = a[field];
    const right = b[field];
    if (left === null && right !== null) return 1;
    if (right === null && left !== null) return -1;
    const order = left !== null && right !== null ? collator.compare(left, right) : 0;
    return order ? order * (filters.direction === "desc" ? -1 : 1) : a.id.localeCompare(b.id, "en");
  });
}

export function groupCatalogue(entries: CatalogueEntry[]) {
  const groups = new Map<string, CatalogueEntry[]>();
  for (const entry of entries) {
    const group = groups.get(entry.primary);
    if (group) group.push(entry);
    else groups.set(entry.primary, [entry]);
  }
  return groups;
}
