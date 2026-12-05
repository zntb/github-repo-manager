import "server-only";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { backupDatabase, verifyDatabase } from "../../../scripts/sqlite-tools";
import type { BackupStatus } from "../../lib/backup";
import { RequestError } from "../http";
import type { AppDatabase } from "./index";
import { latestBackup } from "./schema";

function backupDirectory(source: string) {
  return `${resolve(source)}.backups`;
}

export function backupStatus(db: AppDatabase, source: string): BackupStatus {
  const backup = db.select({ path: latestBackup.path, verifiedAt: latestBackup.verifiedAt })
    .from(latestBackup).where(eq(latestBackup.id, 1)).get();
  return { databasePath: source, latest: backup && dirname(backup.path) === backupDirectory(source) ? backup : undefined };
}

export async function createCatalogueBackup(db: AppDatabase, source: string) {
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const destination = join(backupDirectory(source), `catalogue-${stamp}-${randomUUID()}.sqlite3`);
  try { await backupDatabase(source, destination); }
  catch { throw new RequestError(500, "Could not create a verified backup. Check that the backup folder is writable and has free space, then try again."); }
  const backup = { path: destination, verifiedAt: new Date().toISOString() };
  db.insert(latestBackup).values({ id: 1, ...backup })
    .onConflictDoUpdate({ target: latestBackup.id, set: backup }).run();
  return backupStatus(db, source);
}

export function verifyCatalogueBackup(db: AppDatabase, source: string) {
  const backup = backupStatus(db, source).latest;
  if (!backup) throw new RequestError(409, "Create a backup before verifying it.");
  const record = and(eq(latestBackup.id, 1), eq(latestBackup.path, backup.path));
  try { verifyDatabase(backup.path); }
  catch {
    db.update(latestBackup).set({ verifiedAt: null }).where(record).run();
    return backupStatus(db, source);
  }
  db.update(latestBackup).set({ verifiedAt: new Date().toISOString() }).where(record).run();
  return backupStatus(db, source);
}
