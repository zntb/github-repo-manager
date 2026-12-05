import type { RemoteRepository } from "./repository";
import { syncLabels, type SyncOutcome } from "./sync";

export const catalogueSyncLabels = { ...syncLabels, never: "Never synced" };
export const catalogueAccessLabels = {
  observed: "Access observed",
  unconfirmed: "Access unconfirmed",
  review: "Review needed",
  local: "Local only",
};
export const freshnessLabels = {
  recent: "Within the last 7 days",
  stale: "More than 7 days ago",
  never: "Never completed",
};

const freshnessWindow = 7 * 24 * 60 * 60 * 1000;

export interface CatalogueEntry extends RemoteRepository {
  id: string;
  localEditedAt: string | null;
  primary: string;
  tags: string[];
  access: keyof typeof catalogueAccessLabels;
  syncStatus: keyof typeof catalogueSyncLabels;
  lastCompleteSyncAt: string | null;
  latestSync?: SyncOutcome;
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
  sync: keyof typeof catalogueSyncLabels | "";
  access: keyof typeof catalogueAccessLabels | "";
  freshness: keyof typeof freshnessLabels | "";
  attention: boolean;
  sort: SortField;
  direction: "asc" | "desc";
  group: boolean;
}

export function readFilters(input: Record<string, string | string[] | undefined>): CatalogueFilters {
  function value(key: string) { const field = input[key]; return typeof field === "string" ? field : ""; }
  function option<T extends string>(key: string, choices: Record<T, string>): T | "" {
    const selected = value(key);
    return Object.hasOwn(choices, selected) ? selected as T : "";
  }
  const sort = value("sort");
  return {
    search: value("search").slice(0, 256).trim(),
    account: value("account"),
    owner: value("owner"),
    visibility: value("visibility"),
    stack: value("stack"),
    sync: option("sync", catalogueSyncLabels),
    access: option("access", catalogueAccessLabels),
    freshness: option("freshness", freshnessLabels),
    attention: value("view") === "attention",
    sort: Object.hasOwn(sortFields, sort) ? sort as SortField : "name",
    direction: value("direction") === "desc" ? "desc" : "asc",
    group: value("group") === "true",
  };
}

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const fields = { name: "name", created: "githubCreatedAt", stack: "primary", modified: "githubUpdatedAt" } as const;

function freshness(timestamp: string | null, now: number): keyof typeof freshnessLabels {
  const completed = timestamp === null ? NaN : Date.parse(timestamp);
  if (!Number.isFinite(completed)) return "never";
  return now - completed <= freshnessWindow ? "recent" : "stale";
}

export function filterCatalogue(entries: CatalogueEntry[], filters: CatalogueFilters, now = Date.now()) {
  const search = filters.search.toLowerCase();
  return entries.filter((entry) => (
    (!filters.account || entry.accounts.some(account => account.id === filters.account)) &&
    (!filters.owner || entry.owner === filters.owner) &&
    (!filters.visibility || entry.visibility === filters.visibility) &&
    (!filters.stack || entry.primary === filters.stack || entry.tags.includes(filters.stack)) &&
    (!filters.sync || entry.syncStatus === filters.sync) &&
    (!filters.access || entry.access === filters.access) &&
    (!filters.freshness || freshness(entry.lastCompleteSyncAt, now) === filters.freshness) &&
    (!filters.attention || (entry.access !== "local" &&
      (entry.access === "review" || entry.syncStatus === "partial" || entry.syncStatus === "failed" || entry.syncStatus === "deferred"))) &&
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
