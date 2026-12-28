import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, lstatSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { desc, eq } from "drizzle-orm";
import { backupDatabase, verifyBackup } from "../../../scripts/sqlite-tools";
import type { BackupStatus, ManagedBackup } from "../../lib/backup";
import { RequestError } from "../http";
import type { AppDatabase } from "./index";
import { managedBackups } from "./schema";

const backupRetention = 5;

function backupDirectory(source: string) {
  return `${resolve(source)}.backups`;
}

function managedCopies(db: AppDatabase, source: string) {
  const directory = backupDirectory(source);
  return db.select().from(managedBackups)
    .orderBy(desc(managedBackups.createdAt), managedBackups.path).all()
    .filter(({ path }) => dirname(path) === directory && resolve(path) === path);
}

async function pruneBackups(db: AppDatabase, source: string) {
  for (const backup of managedCopies(db, source).slice(backupRetention)) {
    db.delete(managedBackups).where(eq(managedBackups.path, backup.path)).run();
    await rm(backup.path, { force: true });
  }
}

function fileStatus(path: string): Pick<ManagedBackup, "availability" | "size"> {
  try {
    if (lstatSync(dirname(path)).isDirectory()) {
      const file = lstatSync(path);
      if (file.isFile()) {
        accessSync(path, constants.R_OK);
        return { availability: "available", size: file.size };
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { availability: "missing", size: null };
  }
  return { availability: "unavailable", size: null };
}

export function backupStatus(db: AppDatabase, source: string): BackupStatus {
  const backups = managedCopies(db, source).map(record => ({
    ...record, ...fileStatus(record.path),
    id: createHash("sha256").update(record.path).digest("hex"),
  }));
  return { databasePath: source, backups };
}

// Resolve against the current catalogue each time, including after retention or a restart.
export function selectedBackup(db: AppDatabase, source: string, id: unknown) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) throw new RequestError(400, "Select a managed backup.");
  const backup = backupStatus(db, source).backups.find(record => record.id === id);
  if (!backup) throw new RequestError(404, "This backup is no longer listed. Reload Recovery and select another copy.");
  return backup;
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

export function verifyCatalogueBackup(db: AppDatabase, source: string, id: unknown) {
  const backup = selectedBackup(db, source, id);
  const record = eq(managedBackups.path, backup.path);
  let verifiedAt = null;
  if (backup.availability === "available") {
    try {
      verifyBackup(backup.path);
      verifiedAt = new Date().toISOString();
    } catch { /* A failed check invalidates only this copy. */ }
  }
  db.update(managedBackups).set({ verifiedAt }).where(record).run();
  return backupStatus(db, source);
}
