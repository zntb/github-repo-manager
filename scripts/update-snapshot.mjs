import { backupDatabase } from "./sqlite-tools.ts";

// Startup opens SQLite synchronously. Finish the asynchronous online backup in
// a separate Node process while the opener holds the SQLite writer reservation.
const [source, destination, migrations] = process.argv.slice(2);
try {
  await backupDatabase(source, destination, migrations);
  process.stdout.write("verified");
} catch (error) {
  const code = error?.code;
  if (code === "ENOSPC" || code === "SQLITE_FULL") process.stdout.write("full");
  else if (["EACCES", "EPERM", "EROFS", "EEXIST", "ENOTDIR", "ENOENT", "SQLITE_CANTOPEN"].includes(code)) {
    process.stdout.write("folder");
  } else if (/integrity check|foreign key check|migration history/i.test(error?.message)) {
    process.stdout.write("verification");
  }
  process.exitCode = 1;
}
