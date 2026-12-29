import "server-only";
import { createHash } from "node:crypto";
import { count } from "drizzle-orm";
import { catalogueAccessLabels, catalogueSyncLabels, type CatalogueEntry } from "../lib/catalogue";
import type { AppDatabase } from "./db";
import { notes } from "./db/schema";

export interface CatalogueExportRow {
  fullName: string;
  owner: string;
  visibility: string;
  primaryStack: string;
  stacks: string;
  personalTags?: string;
  favorite: string;
  githubAccess: string;
  syncStatus: string;
  lastSyncAttempt: string;
  lastCompleteSync: string;
  createdOnGitHub: string;
  modifiedOnGitHub: string;
  notes: string;
}

const columns: Array<[keyof CatalogueExportRow, string]> = [
  ["fullName", "Repository"],
  ["owner", "Owner"],
  ["visibility", "Visibility"],
  ["primaryStack", "Primary stack"],
  ["stacks", "Stack tags"],
  ["personalTags", "Personal tags"],
  ["favorite", "Favorite"],
  ["githubAccess", "GitHub access"],
  ["syncStatus", "Sync status"],
  ["lastSyncAttempt", "Last sync attempt"],
  ["lastCompleteSync", "Last complete sync"],
  ["createdOnGitHub", "Created on GitHub"],
  ["modifiedOnGitHub", "Modified on GitHub"],
  ["notes", "Notes"],
];

export function catalogueExportPreview(entries: CatalogueEntry[]) {
  const selection = entries.map(({ id, fullName, visibility, personalTags }) => [id, fullName, visibility, personalTags]);
  return {
    total: entries.length,
    publicCount: entries.filter(entry => entry.visibility === "public").length,
    privateCount: entries.filter(entry => entry.visibility === "private").length,
    internalCount: entries.filter(entry => entry.visibility === "internal").length,
    version: createHash("sha256").update(JSON.stringify(selection)).digest("hex"),
  };
}

export function catalogueNoteCounts(db: AppDatabase) {
  const rows = db.select({ repositoryId: notes.repositoryId, total: count() }).from(notes).groupBy(notes.repositoryId).all();
  return new Map(rows.map(row => [row.repositoryId, row.total]));
}

export function catalogueExportRows(entries: CatalogueEntry[], noteCounts: Map<string, number>,
  { publicOnly = false, excludePersonalTags = false } = {}): CatalogueExportRow[] {
  const selected = publicOnly ? entries.filter(entry => entry.visibility === "public") : entries;
  return selected.map(entry => ({
    fullName: entry.fullName,
    owner: entry.owner,
    visibility: entry.visibility,
    primaryStack: entry.primary,
    stacks: entry.tags.join(", "),
    ...(!excludePersonalTags && { personalTags: entry.personalTags.join(", ") }),
    favorite: entry.favorite ? "yes" : "no",
    githubAccess: catalogueAccessLabels[entry.access],
    syncStatus: catalogueSyncLabels[entry.syncStatus],
    lastSyncAttempt: entry.latestSync?.attemptedAt ?? "",
    lastCompleteSync: entry.lastCompleteSyncAt ?? "",
    createdOnGitHub: entry.githubCreatedAt,
    modifiedOnGitHub: entry.githubUpdatedAt ?? "",
    notes: String(noteCounts.get(entry.id) ?? 0),
  }));
}

/** Quotes a value for CSV and stops a spreadsheet from running a leading formula. */
export function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll("\"", "\"\"")}"` : safe;
}

export function catalogueCsv(rows: CatalogueExportRow[], { excludePersonalTags = false } = {}) {
  const included = columns.filter(([key]) => !excludePersonalTags || key !== "personalTags");
  const header = included.map(([, label]) => csvCell(label)).join(",");
  const lines = rows.map(row => included.map(([key]) => csvCell(row[key] ?? "")).join(","));
  return `${[header, ...lines].join("\r\n")}\r\n`;
}
