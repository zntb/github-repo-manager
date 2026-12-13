import "server-only";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { desc, eq } from "drizzle-orm";
import { backupDatabase, verifyBackup } from "../../../scripts/sqlite-tools";
import type { BackupStatus } from "../../lib/backup";
import { RequestError } from "../http";
import type { AppDatabase } from "./index";
import { managedBackups } from "./schema";

const backupRetention = 5;

function backupDirectory(source: string) {
  return `${resolve(source)}.backups`;
}

async function pruneBackups(db: AppDatabase, source: string) {
  const directory = backupDirectory(source);
  const backups = db.select({ path: managedBackups.path }).from(managedBackups)
    .orderBy(desc(managedBackups.createdAt), managedBackups.path).all()
    .filter(backup => dirname(backup.path) === directory);
  for (const backup of backups.slice(backupRetention)) {
    db.delete(managedBackups).where(eq(managedBackups.path, backup.path)).run();
    await rm(backup.path, { force: true });
  }
}

export function backupStatus(db: AppDatabase, source: string): BackupStatus {
  const directory = backupDirectory(source);
  const backups = db.select({ path: managedBackups.path, verifiedAt: managedBackups.verifiedAt })
    .from(managedBackups).orderBy(desc(managedBackups.createdAt), managedBackups.path).all()
    .filter(backup => dirname(backup.path) === directory);
  const verified = backups.find(backup => backup.verifiedAt !== null);
  return {
    databasePath: source, latest: backups[0],
    lastVerified: verified?.verifiedAt ? { path: verified.path, verifiedAt: verified.verifiedAt } : undefined,
  };
}

export async function createCatalogueBackup(db: AppDatabase, source: string) {
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const destination = join(backupDirectory(source), `catalogue-${stamp}-${randomUUID()}.sqlite3`);
  try { await backupDatabase(source, destination); }
  catch { throw new RequestError(500, "Could not create a verified backup. Check that the backup folder is writable and has free space, then try again."); }
  const now = new Date().toISOString();
  db.insert(managedBackups).values({ path: destination, createdAt: now, verifiedAt: now }).run();
  await pruneBackups(db, source);
  return backupStatus(db, source);
}

export function verifyCatalogueBackup(db: AppDatabase, source: string) {
  const backup = backupStatus(db, source).latest;
  if (!backup) throw new RequestError(409, "Create a backup before verifying it.");
  const record = eq(managedBackups.path, backup.path);
  try { verifyBackup(backup.path); }
  catch {
    db.update(managedBackups).set({ verifiedAt: null }).where(record).run();
    return backupStatus(db, source);
  }
  db.update(managedBackups).set({ verifiedAt: new Date().toISOString() }).where(record).run();
  return backupStatus(db, source);
}
