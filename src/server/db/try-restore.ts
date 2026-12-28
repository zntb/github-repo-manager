import "server-only";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { backupDatabase, migrateRestoredCopy } from "../../../scripts/sqlite-tools";
import type { RestoreReport, restoreSteps } from "../../lib/backup";
import { RequestError } from "../http";
import { UnlockAttempts } from "../vault/attempts";
import { unwrapKey } from "../vault/crypto";
import { selectedBackup } from "./backup";
import type { AppDatabase } from "./index";
import { vault } from "./schema";

// Compare catalogue data, excluding migration and backup bookkeeping.
const records = {
  repository: "Repositories", repository_note: "Notes", environment_profile: "Setup profiles",
  setup_item: "Setup items", environment_variable: "Environment variables",
  vault: "Vaults", secret_record: "Encrypted records", github_account: "Accounts",
  github_credential: "Credentials", repository_credential: "Repository links",
  catalogue_view: "Saved views", repository_organization: "Repository settings",
  stack_detection: "Stack detections", stack_override: "Stack overrides",
  github_validator: "GitHub validators", repository_sync: "Repository syncs",
  bulk_sync_result: "Bulk results", bulk_sync_run: "Bulk runs", bulk_sync_item: "Bulk items",
};

function counts(copy: Database.Database, beforeMigration: boolean) {
  const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
  return Object.keys(records).map(table => {
    // Older backups may predate a feature. After migration every table must exist.
    if (beforeMigration && !tables.includes(table)) return 0;
    return copy.prepare(`SELECT count(*) FROM "${table}"`).pluck().get() as number;
  });
}

const attempts = new UnlockAttempts();
let busy = false;

async function checkVault(copy: Database.Database, passphrase?: string): Promise<RestoreReport["vault"]> {
  const envelope = drizzle(copy).select().from(vault).get();
  if (!envelope) return "absent";
  if (passphrase === undefined) return "unchecked";
  const key = await unwrapKey(passphrase, envelope);
  if (!key) {
    attempts.fail();
    return "failed";
  }
  key.fill(0);
  attempts.reset();
  return "unlocked";
}

async function rehearse(path: string, directory: string, passphrase?: string): Promise<RestoreReport> {
  let step: keyof typeof restoreSteps = "copy";
  const report: RestoreReport = { counts: [] };
  try {
    const staged = await backupDatabase(path, join(directory, "catalogue.sqlite3"));
    const copy = new Database(staged, { fileMustExist: true });
    try {
      const before = counts(copy, true);
      migrateRestoredCopy(copy, undefined, current => { step = current; });
      step = "counts";
      const after = counts(copy, false);
      report.counts = Object.values(records).map((label, index) => ({ label, before: before[index], after: after[index] }));
      if (report.counts.some(count => count.before !== count.after)) report.failed = step;
      else report.vault = await checkVault(copy, passphrase).catch(() => "failed" as const);
    } finally { copy.close(); }
  } catch {
    // Do not return SQLite diagnostics or paths from the temporary directory.
    report.failed = step;
  }
  return report;
}

export async function tryRestore(db: AppDatabase, source: string, id: unknown, passphrase?: string) {
  const backup = selectedBackup(db, source, id);
  if (backup.availability !== "available") throw new RequestError(404, "Backup unavailable. Reload Recovery or select another copy.");
  if (busy) throw new RequestError(409, "Wait for the current restore check to finish.");
  if (passphrase !== undefined && attempts.wait() > 0) {
    throw new RequestError(429, `Too many failed attempts. Try again in ${Math.ceil(attempts.wait() / 1000)} seconds.`);
  }
  busy = true;
  try {
    const directory = await mkdtemp(join(tmpdir(), "repo-manager-restore-"));
    try { return await rehearse(backup.path, directory, passphrase); }
    finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
  } finally { busy = false; }
}
