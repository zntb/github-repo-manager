# Contributing

Contributions to GitHub Repository Manager are welcome. Read the [Code of Conduct](CODE_OF_CONDUCT.md) before participating.

## Report a bug or suggest a feature

Search the [issue tracker](https://github.com/zntb/github-repo-manager/issues) for existing reports. For a bug, include your operating system, app version or commit, steps to reproduce it, and what you expected and observed. For a feature, describe the workflow it would improve and the outcome you want.

Use synthetic data in public reports, screenshots, and tests. Remove GitHub tokens, vault passphrases, environment values, private repository details, and catalogue data. Follow the [security policy](SECURITY.md) to report suspected vulnerabilities privately.

## Develop and verify a change

Follow the [installation and development instructions](README.md#install) for the supported Node.js and npm versions. Keep development data separate from your regular catalogue by setting `REPO_MANAGER_DB_PATH` to a test SQLite file. Use the existing GitHub fixtures for automated tests.

Run the [verification commands](README.md#verification) relevant to your change. The release workflow checks type safety, lint, unit tests, the production build, startup, and browser behavior on Windows and Ubuntu. When changing a database migration, verify it against an existing catalogue as well as a fresh one. For UI changes, include any keyboard and narrow-screen checks you ran.

### Changes to startup and migrations

Keep [the upgrade snapshot helper](scripts/update-snapshot.mjs), [SQLite tools](scripts/sqlite-tools.ts), and the `drizzle` directory available from the project root at runtime. Startup reserves the SQLite writer while a separate Node process uses the same asynchronous backup routine as manual backups. Only a successful exit with explicit verification lets an upgrade of a populated catalogue proceed.

Use [the upgrade tests](tests/update-backup.test.ts) to check vault recovery, committed data in the write-ahead log, and preservation of the old schema when a backup fails. The [browser tests](e2e/backup.spec.ts) exercise both retry destinations and check that visiting Recovery or querying health cannot resume a paused upgrade.

### Changes to backup recovery

Resolve each selected backup by its managed ID in [backup management](src/server/db/backup.ts). Keep the restore destination under server control. The CLI and [Try restore](src/server/db/try-restore.ts) share the staged copy and migration checks in [SQLite tools](scripts/sqlite-tools.ts). Keep the record count list in sync with catalogue tables and account for tables introduced by later migrations.

Use the [backup tests](tests/backup.test.ts) and [Recovery browser tests](e2e/backup.spec.ts) to check missing and corrupt files, expired selections, earlier schemas, and passphrase changes. A rehearsal must leave the active catalogue, backup file, and vault sessions unchanged.

### Changes to catalogue exports

Build the [preview](src/server/catalogue-export.ts) from every filtered match before pagination. Keep repository details on the server and send only counts and a selection version to the [dialog](src/app/catalogue-export.tsx). The [download route](src/app/api/export/route.ts) checks that version and applies the same privacy choices to both formats. Keep `publicOnly` separate from the catalogue visibility filter so it can only narrow the result.

Use the [export tests](tests/catalogue-export.test.ts) to check the field list, empty CSV headers and formula protection. The [browser checks](e2e/catalogue-export.spec.ts) compare downloaded files with the preview across two pages, including internal repositories and a changed selection.

### Changes to diagnostics

Build the [diagnostic summary](src/server/db/diagnostics.ts) from explicitly approved fields. Use aggregate queries and fixed codes. Keep raw health responses, exception messages and backup paths out of the preview. Follow the [security policy](SECURITY.md) and [OWASP guidance on excluding sensitive data](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude).

Use the [unit tests](tests/diagnostics.test.ts) for migration history, backup selection and code filtering. The [browser checks](e2e/diagnostics.spec.ts) seed private markers and compare the local response, preview and clipboard text. Keep copying an explicit action that makes no network request.

### Changes to vault sessions

Keep idle and absolute expiry in [VaultSessions](src/server/vault/sessions.ts). The [status endpoint](src/app/api/vault/route.ts) reads the session without touching it. The [shared client](src/app/vault-session.tsx) uses server time and expiry to schedule local masking. A tab that reaches its deadline may have missed activity in another tab. Only an explicit lock should send a lock request.

Register protected work with `useVaultActivity`. Cross-tab messages only invalidate local state. Keep credentials and session identifiers out of messages and browser storage. Check [session limits](tests/vault.test.ts), [two-tab expiry](e2e/vault.spec.ts) and [bulk pause and resume](e2e/bulk-sync.spec.ts) after changes.

### Changes to new note and credential saves

[The client](src/app/save-operation.tsx) sends a fresh UUID with each intentional creation. A retry of that request must reuse its ID. Call [the save helpers](src/server/save-operations.ts) inside the same immediate transaction as the insert. For credentials, check before GitHub validation and again in the transaction because another request can finish during validation.

`POST /api/save-status` accepts only a save type and operation ID from the client. A check that finds no committed result closes that ID so a delayed write cannot succeed after the user retries. Keep the 1,024 most recent outcomes independent of the original records to handle deletion. Never put form contents, tokens, or response bodies in this table or in session storage.

Use the [transaction tests](tests/save-operations.test.ts) and [browser checks](e2e/save-operations.spec.ts) to cover rollback, pruning, simultaneous requests, lost responses and deliberate repeat saves.

### Changes to notes and setup

Send the revision that the editor opened with each update or delete. In the same immediate SQLite transaction, check it with [`checkRevision`](src/server/repository-local.ts), apply the write, and advance the affected revisions. A change to a variable’s actual value advances the variable revision. Changes to child records also advance the parent revision so that an earlier deletion request cannot remove new work.

Use the [two-tab tests](e2e/edit-conflicts.spec.ts) to check stale saves, deletes, and draft recovery. Only a conflict tagged `stale` should trigger version review. Keep actual environment values out of errors and comparisons.

### Changes to credential checks and disconnection

Keep the [access check](src/server/github/credentials.ts) scoped to the saved credential and its resource owner. Verify identity before listing, honor credential cooldowns and check the vault session before each read. Only a verified file response can confirm file access. Keep token bytes, file contents and raw GitHub errors out of stored results and API responses.

The Connections page posts `previewDisconnect` to `/api/credentials`, then includes the returned `version` with `disconnect`. Recheck the affected repositories and token revision in the deletion transaction. The [credential tests](tests/credentials.test.ts) and [browser checks](e2e/credential-management.spec.ts) cover stale previews, token replacement, retained notes and keyboard focus.

### Changes to bulk sync

The [selection query](src/server/github/sync-selection.ts) groups credentials and repository links by GitHub account. The [preview](src/lib/sync-selection.ts) counts shared repositories once. Keep the query independent of catalogue filters and pagination. Validate the preview inside the transaction that creates the run, before replacing the previous report. Preserve the saved account IDs through discovery, fallback requests, and resume.

Save each repository checkpoint and latest bulk result in the same transaction. The [report query](src/server/github/bulk.ts) relies on that guarantee to exclude pending items from **This run**. Apply the same filter to counts and paginated rows. Preserve the start time and login snapshot on resume.

Recheck [retry eligibility](src/lib/sync.ts) inside the transaction that creates the retry. Honor persisted credential cooldowns during discovery, metadata prefetch and repository reads. Status polling must never submit another sync.

Use the [sync tests](tests/sync.test.ts) and [browser checks](e2e/bulk-sync.spec.ts) to exercise shared repositories, credentials without links, filtered retries, accounts disconnected between preview and submission, and recovery after lost status updates.

## Open a pull request

Keep the change focused. Explain the problem, what you changed, and how you verified it. Link relevant issues and include screenshots for visible changes when they help reviewers. Update the documentation when behavior or setup changes. Contributions are licensed under the project's [MIT License](LICENSE).
