# GitHub Repository Manager

## Vault recovery

The vault wraps a random data key with a passphrase-derived scrypt key. The data key encrypts GitHub tokens and actual environment values. Changing the passphrase replaces the key wrap and closes other unlock sessions while preserving encrypted records.

Keep the passphrase somewhere you can recover it. A forgotten passphrase leaves its vault and backups encrypted. A backup requires the passphrase in use when that backup was created. GitHub tokens can be replaced through GitHub if you rebuild access to the repositories.

The vault protects stored values. Clipboard contents, and values on a machine that has already been compromised, fall outside that protection.

## Backup and restore

Make a backup after the application has created its SQLite catalogue. The SQLite backup API copies a consistent snapshot while the app is running, including committed data still in WAL. It copies catalogue metadata, notes, setup, and vault ciphertext to one file.

```text
npm run db:backup -- "backups/catalogue.sqlite3"
```

Stop the app before restoring. Restore into a new database path. The command checks the backup, applies the checked-in migrations to a copy, and verifies SQLite integrity and foreign keys before writing the new destination. Keep the existing catalogue available separately until the restored instance has been checked.

```text
npm run db:restore -- "backups/catalogue.sqlite3" "restored/catalogue.sqlite3"
npm run db:verify -- "restored/catalogue.sqlite3"
```

Start the app with `REPO_MANAGER_DB_PATH` set to the restored file. Open the catalogue and unlock with the passphrase in use when the backup was taken. Keep backup files private because they contain local notes and repository details.
