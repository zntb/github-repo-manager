# GitHub Repository Manager improvements

The initial review covered commit `eae1bdf`. All ten recommendations are complete.

| Status | Improvements | User benefit |
| --- | --- | --- |
| Complete | 1–8 | Protect local work, rehearse recovery, clarify sync results, check credential access, warn before locking and prevent duplicate saves |
| Complete | 9 | Review diagnostic details before sharing |
| Complete | 10 | Review private data and choose what to include in catalogue downloads |

## Protect local work

### 1. Require a verified snapshot before upgrading an existing catalogue ✅

[Startup](src/server/db/index.ts) now requires a [verified SQLite snapshot](src/server/db/update.ts) before applying pending migrations to a catalogue containing user data, including a vault alone. It uses the [SQLite backup API](https://www.sqlite.org/backup.html) to include committed writes in the [write-ahead log](https://www.sqlite.org/wal.html#the_wal_file).

Creation or verification failure pauses the upgrade. [Recovery](README.md#before-a-catalogue-update) stays available with **Retry backup** and **Choose backup folder**. An alternate directory applies only to the current upgrade.

**Verified** — [Unit tests](tests/update-backup.test.ts) restored a vault-only snapshot and a recently committed note with an open reader. Backup write and verification failures preserved the old schema. [Browser tests](e2e/backup.spec.ts) confirmed that Recovery and health checks keep the upgrade paused and that both retry destinations work.

### 2. Prevent one tab from silently overwriting another ✅

[Notes](src/server/repository-local.ts) and [setup entries](src/server/setup.ts) now check the editor’s revision in the same SQLite transaction as the update or delete. Changes to child records also invalidate old requests to delete a profile or remove a repository.

The [editor](README.md#editing-in-two-tabs) keeps ordinary drafts open and offers **Compare changes** and **Load latest**. **Save as new note** also works after deletion of the original. A conflicting actual environment value requires fresh entry and stays out of comparisons and error responses.

**Verified** — [Two-tab browser tests](e2e/edit-conflicts.spec.ts) cover draft recovery, review before deletion, and fresh entry of actual values. [Note tests](tests/notes.test.ts) cover identical timestamps and invalid revisions. [Setup tests](tests/setup.test.ts) check that stale changes leave encrypted values intact.

### 3. Make recovery possible when the newest backup is unusable ✅

[Recovery](README.md#try-restoring-an-older-backup) lists managed copies with creation and verification times, size, path, and availability. [Verify backup](src/server/db/backup.ts) checks the selected copy by its managed ID.

[Try restore](src/server/db/try-restore.ts) migrates a temporary copy, checks integrity and foreign keys, and compares record counts before and after migration. An optional **Check backup vault** action tests the passphrase from the backup date without opening a session.

**Verified** — [Browser tests](e2e/backup.spec.ts) recovered an older copy with the newest file missing or damaged, checked an earlier passphrase, and returned to the original catalogue. [Unit tests](tests/backup.test.ts) covered stale IDs, historical migrations, and preservation of the active database and backup.

## Make everyday actions predictable

### 4. Preview the exact sync selection ✅

The [bulk sync preview](README.md#preview-the-sync-selection) lists selected logins and counts credentials and distinct linked repositories across the catalogue. It explains that discovery can add more repositories. **Use filtered account** applies the catalogue’s account filter to sync with one click.

[Bulk sync](src/server/github/bulk.ts) checks the selected accounts, credentials, and repository links against the preview before queuing work. A changed selection requires review. The run saves the chosen login IDs, including when all accounts were selected.

**Verified** — [Browser tests](e2e/bulk-sync.spec.ts) cover the filter shortcut, a shared repository, fallback credentials, retries, and a disconnected account. [Unit tests](tests/sync.test.ts) cover stale selections and resuming with the original login IDs.

### 5. Separate the latest run from previous results ✅

The [bulk report](README.md#read-bulk-results-and-retry) separates **This run** from **Latest per repository**. It shows the requested accounts, local start time and counts of refreshed, unchanged, partial, failed and deferred repositories for the selected view.

**Retry eligible now** counts incomplete repositories with an available credential among the selected accounts. The [server](src/server/github/bulk.ts) rechecks eligibility when queuing work and honors [GitHub’s retry guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#handle-rate-limit-errors-appropriately). The panel shows retry times in the browser’s time zone and flags stale progress after three failed status checks.

**Verified** — [Unit tests](tests/sync.test.ts) retried two of ten repositories, kept all ten in the broader view and confirmed that deferred credentials received no early requests. [Browser tests](e2e/bulk-sync.spec.ts) covered switching views, local retry times, restart, and reconnecting without resubmitting. [Pagination tests](e2e/catalogue-organization.spec.ts) checked totals across 120 results.

### 6. Explain credential health and the impact of disconnecting ✅

[Connections](README.md#check-access-or-disconnect-a-credential) shows the last check in local time. **Check access** reports repository listing and a sample file read separately. The [credentials service](src/server/github/credentials.ts) checks the saved GitHub identity and discards results if the credential changes during the check.

**Disconnect locally** counts repositories that would become local-only and those with another credential. Confirmation rechecks the impact. Replacement and disconnection notices link to [GitHub token management](https://github.com/settings/personal-access-tokens) because the old token may still work elsewhere.

**Verified** — [Browser tests](e2e/credential-management.spec.ts) disconnected a credential linked to two repositories. The dialog correctly predicted that one would become local-only and one would keep another credential. Both kept their notes. A single status message appeared and focus moved to the next credential or heading. [Unit tests](tests/credentials.test.ts) covered stale confirmations, concurrent replacement and rate limits. The [upgrade test](tests/release.test.ts) preserved an existing token and its validation time.

### 7. Warn before the vault locks ✅

[Navigation](README.md#before-the-vault-locks) shows the remaining time and offers **Lock now**. A tab with a protected editor or running sync warns once in the last minute. Unlocking in place preserves the current repository or bulk report.

The [vault endpoint](src/app/api/vault/route.ts) reports the server clock and expiry without extending the session. The [server](src/server/vault/sessions.ts) enforces both limits in line with [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#session-expiration).

**Verified** — [Session tests](tests/vault.test.ts) covered idle expiry and the absolute limit. [Browser tests](e2e/vault.spec.ts) checked masking and empty secret inputs across two tabs. The [bulk sync test](e2e/bulk-sync.spec.ts) unlocked on the same report and resumed the original run.

## Reduce repeat work and improve support

### 8. Reconcile uncertain saves before retrying ✅

[New note and credential saves](README.md#when-a-save-response-is-lost) use unique operation IDs. The [server](src/server/save-operations.ts) records the result reference in the same transaction as the insert and keeps the latest 1,024 outcomes. Replaying a completed operation leaves the original record intact.

After a lost response, the [client](src/app/save-operation.tsx) checks the ID without resending the draft or token. If the server is unreachable, **Check save status** repeats the check. A missing result closes the attempt before a new submission is allowed.

**Verified** — [Browser tests](e2e/save-operations.spec.ts) dropped successful responses for both notes and credentials. Each replay left one record, and a second deliberate submission created a separate record. [Unit tests](tests/save-operations.test.ts) covered rollback, removal, delayed requests and the retention limit.

### 9. Offer a private diagnostic summary ✅

[Recovery](README.md#private-diagnostic-summary) previews a local summary of the app version, platform, migration status, backup age, recent error codes and aggregate counts. **Copy diagnostic summary** copies the reviewed text without sending a report.

The [diagnostic view of Health](src/app/api/health/route.ts) uses [approved fields and fixed codes](src/server/db/diagnostics.ts) in line with the [security policy](SECURITY.md) and [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude).

**Verified** — [Browser tests](e2e/diagnostics.spec.ts) checked that synthetic messages, paths, names, request data, tokens, cookies, notes and environment values stayed out of the response, preview and clipboard. The [unit tests](tests/diagnostics.test.ts) covered unavailable backups, invalid codes, migration history and startup errors.

### 10. Add a privacy preview for catalogue exports ✅

The [export preview](README.md#preview-a-catalogue-export) counts all filtered matches across pages and shows public, private and internal totals for the file. **Public repositories only** narrows the matches. **Exclude personal tags** removes the CSV column or JSON field. The [server](src/app/api/export/route.ts) checks for changes before downloading and applies both choices to either format.

**Verified** — [Browser tests](e2e/catalogue-export.spec.ts) downloaded CSV and JSON for all four combinations of options from the second page of 53 matches. Both formats preserved the filtered order and excluded the requested data. [Unit tests](tests/catalogue-export.test.ts) checked changes with identical counts, empty CSV headers and spreadsheet formula protection.
