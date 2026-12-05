import { databasePath } from "../src/server/db/path.ts";
import { backupDatabase, restoreDatabase, verifyDatabase } from "./sqlite-tools.ts";

const [action, file, target, ...extra] = process.argv.slice(2);
try {
  if (action === "backup" && file && !target) {
    console.log(`Backup saved to ${await backupDatabase(databasePath(), file)}`);
  } else if (action === "restore" && file && !extra.length) {
    console.log(`Restored and migrated ${await restoreDatabase(file, target || databasePath())}`);
  } else if (action === "verify" && !target) {
    console.log(`SQLite integrity, foreign keys, and ${verifyDatabase(file || databasePath())} migrations verified.`);
  } else {
    throw new Error("Use db:backup -- <backup-file>, db:restore -- <backup-file> [new-database-file], or db:verify -- [database-file].");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "The SQLite operation failed.");
  if (action === "restore" && file) {
    console.error("Keep the existing catalogue. Select a verified backup and a new database path before retrying restore.");
  }
  process.exitCode = 1;
}
