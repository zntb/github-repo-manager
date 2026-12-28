import { connection } from "next/server";
import { databasePath, openPageDatabase } from "@/server/db";
import { backupStatus } from "@/server/db/backup";
import { updateNotice } from "@/server/db/update";
import { BackupPanel } from "./backup-panel";
import { DatabaseFailure } from "./database-failure";
import { DiagnosticPanel } from "./diagnostic-panel";

export default async function RecoveryPage() {
  await connection();
  const { db, error } = openPageDatabase();
  const update = updateNotice();
  return <>
    <h1>Backup and recovery</h1>
    {update && <p>Verified copy before this update <code>{update.backup}</code></p>}
    {error ? <DatabaseFailure error={error} recoveryPage /> : <BackupPanel initial={backupStatus(db, databasePath())} />}
    <DiagnosticPanel />
    <section className="panel" aria-labelledby="restore-heading">
      <h2 id="restore-heading">Restore into a new database</h2>
      <ol className="list-decimal pl-5">
        <li>Stop Repository Manager. Keep the existing catalogue and choose a new path for the restored copy.</li>
        <li>From the project directory, restore and verify the copy.
          <pre className="my-2 overflow-auto"><code>{'npm run db:restore -- "<backup-file>" "<new-database-file>"\n' +
            'npm run db:verify -- "<new-database-file>"'}</code></pre>
        </li>
        <li>Set <code>REPO_MANAGER_DB_PATH</code> to the restored file and start the app. Open the catalogue and unlock
          the vault with the passphrase in use when the backup was taken.</li>
      </ol>
    </section>
  </>;
}
