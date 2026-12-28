import "server-only";
import { and, between, count, inArray, ne, sql } from "drizzle-orm";
import journal from "../../../drizzle/meta/_journal.json";
import packageInfo from "../../../package.json";
import { relativeTimeLabel } from "../../lib/relative-time";
import { syncFailureCauses, type SyncFailureCode } from "../../lib/sync";
import { backupStatus } from "./backup";
import { catalogueCheck } from "./health";
import { database, databasePath, type AppDatabase } from "./index";
import { accounts, bulkResults, credentials, notes, repositories, syncRecords } from "./schema";
import { DatabaseStartupError } from "./startup-error";

function migrationStatus(db: AppDatabase) {
  const applied = db.all<{ created_at: number }>(sql`
    SELECT created_at FROM __drizzle_migrations ORDER BY created_at LIMIT ${journal.entries.length + 1}
  `);
  if (applied.some((row, i) => row.created_at !== journal.entries[i]?.when)) return "Unexpected history";
  return applied.length === journal.entries.length ? "Current" : "Pending";
}

function backupAge(db: AppDatabase, path: string, now: number) {
  const { backups } = backupStatus(db, path);
  const latest = backups.find(copy => copy.availability === "available" && copy.verifiedAt &&
    Date.parse(copy.verifiedAt) <= now && Date.parse(copy.createdAt) <= now);
  return latest ? relativeTimeLabel(latest.createdAt, now) : "None available";
}

function recentCodes(db: AppDatabase, now: number) {
  const allowed = Object.keys(syncFailureCauses) as SyncFailureCode[];
  const since = new Date(now - 7 * 86_400_000).toISOString();
  const until = new Date(now).toISOString();
  const seen = new Set<string | null>();
  for (const table of [syncRecords, bulkResults]) {
    const rows = db.selectDistinct({ code: table.failureCode }).from(table).where(and(
      ne(table.status, "complete"), between(table.attemptedAt, since, until), inArray(table.failureCode, allowed),
    )).all();
    for (const row of rows) seen.add(row.code);
  }
  // Emit the known constants, never arbitrary strings from the catalogue.
  return allowed.filter(code => seen.has(code));
}

const startupCodes = {
  backup: "backup-failed", migration: "migration-failed", damaged: "database-damaged",
  locked: "database-locked", path: "database-path", open: "database-open",
};

/** Build the exact clipboard text independently of the detailed health and recovery responses. */
export function diagnosticSummary(open = database, path = databasePath(), now = Date.now()) {
  const header = [
    `App version    ${packageInfo.version}`,
    `Platform       ${process.platform}`,
  ];
  try {
    const db = open();
    const total = (table: typeof repositories | typeof accounts | typeof credentials | typeof notes) =>
      db.select({ value: count() }).from(table).get()!.value;
    const codes: string[] = recentCodes(db, now);
    if (catalogueCheck()?.ok === false) codes.push("database-check");
    return [
      ...header,
      `Migrations     ${migrationStatus(db)}`,
      `Last backup    ${backupAge(db, path, now)}`,
      `Error codes    ${codes.join(", ") || "None"}`,
      `Repositories   ${total(repositories)}`,
      `Accounts       ${total(accounts)}`,
      `Credentials    ${total(credentials)}`,
      `Notes          ${total(notes)}`,
    ].join("\n");
  } catch (error) {
    const issue = error instanceof DatabaseStartupError ? error.issue : undefined;
    const code = issue && Object.hasOwn(startupCodes, issue) ? startupCodes[issue] : "local-error";
    const status = issue === "backup" ? "Paused" : issue === "migration" ? "Failed" : "Unknown";
    return [...header, `Migrations     ${status}`, "Last backup    Unknown", `Error codes    ${code}`, "Counts         Unavailable"].join("\n");
  }
}
