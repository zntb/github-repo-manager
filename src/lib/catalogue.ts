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
  localRevision: number;
  primary: string;
  tags: string[];
  favorite: boolean;
  personalTags: string[];
  access: keyof typeof catalogueAccessLabels;
  syncStatus: keyof typeof catalogueSyncLabels;
  lastCompleteSyncAt: string | null;
  /** Local note titles and bodies, so a search can match the words inside a note. */
  noteText?: string;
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
  personalTag: string;
  favorites: boolean;
  forked: boolean;
  sync: keyof typeof catalogueSyncLabels | "";
  access: keyof typeof catalogueAccessLabels | "";
  freshness: keyof typeof freshnessLabels | "";
  attention: boolean;
  sort: SortField;
  direction: "asc" | "desc";
  group: boolean;
  compact: boolean;
}

export function readFilters(input: Record<string, string | string[] | undefined>): CatalogueFilters {
  function value(key: string) { const field = input[key]; return typeof field === "string" ? field.slice(0, 256) : ""; }
  function option<T extends string>(key: string, choices: Record<T, string>): T | "" {
    const selected = value(key);
    return Object.hasOwn(choices, selected) ? selected as T : "";
  }
  const sort = value("sort");
  return {
    search: value("search").trim(),
    account: value("account"),
    owner: value("owner"),
    visibility: value("visibility"),
    stack: value("stack"),
    personalTag: normalizePersonalTag(value("tag")) ?? "",
    favorites: value("favorites") === "true",
    forked: value("forked") === "true",
    sync: option("sync", catalogueSyncLabels),
    access: option("access", catalogueAccessLabels),
    freshness: option("freshness", freshnessLabels),
    attention: value("view") === "attention",
    sort: Object.hasOwn(sortFields, sort) ? sort as SortField : "name",
    direction: value("direction") === "desc" ? "desc" : "asc",
    group: value("group") === "true",
    compact: value("compact") === "true",
  };
}

export const personalTagLimit = 48;

export function normalizePersonalTag(value: unknown) {
  if (typeof value !== "string") return;
  const tag = value.trim().replace(/ +/g, " ").toLowerCase().normalize("NFC");
  if (tag.length <= personalTagLimit && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]*$/u.test(tag)) return tag;
}

export function catalogueQuery(filters: CatalogueFilters) {
  const params = new URLSearchParams();
  const fields = {
    search: filters.search, account: filters.account, owner: filters.owner,
    visibility: filters.visibility, stack: filters.stack, tag: filters.personalTag,
    sync: filters.sync, access: filters.access, freshness: filters.freshness,
  };
  for (const [name, value] of Object.entries(fields)) if (value) params.set(name, value);
  if (filters.attention) params.set("view", "attention");
  if (filters.favorites) params.set("favorites", "true");
  if (filters.forked) params.set("forked", "true");
  if (filters.sort !== "name") params.set("sort", filters.sort);
  if (filters.direction === "desc") params.set("direction", "desc");
  if (filters.group) params.set("group", "true");
  if (filters.compact) params.set("compact", "true");
  return params.toString();
}

export function catalogueHref(query: string, page = 1, report = 1, latest = false) {
  const params = new URLSearchParams(query);
  if (page > 1) params.set("page", String(page));
  if (report > 1) params.set("report", String(report));
  if (latest) params.set("results", "latest");
  return params.size ? `/?${params}` : "/";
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
    (!filters.personalTag || entry.personalTags.includes(filters.personalTag)) &&
    (!filters.favorites || entry.favorite) &&
    (!filters.forked || entry.fork) &&
    (!filters.sync || entry.syncStatus === filters.sync) &&
    (!filters.access || entry.access === filters.access) &&
    (!filters.freshness || freshness(entry.lastCompleteSyncAt, now) === filters.freshness) &&
    (!filters.attention || (entry.access !== "local" &&
      (entry.access === "review" || entry.syncStatus === "partial" || entry.syncStatus === "failed" || entry.syncStatus === "deferred"))) &&
    (!search || [entry.fullName, entry.description ?? "", entry.forkParent?.fullName ?? "", entry.primary, ...entry.tags,
      ...entry.personalTags, entry.noteText ?? ""].some(value => value.toLowerCase().includes(search)))
  )).sort((a, b) => {
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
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
