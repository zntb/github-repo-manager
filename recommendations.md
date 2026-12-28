# GitHub Repository Manager improvements

The initial review covered commit `eae1bdf`. Items 1–7 are complete. Items 8–10 are proposals with acceptance checks.

**Next priority — reconcile uncertain saves before retrying.** Check whether a save succeeded after a lost response so a retry cannot create a duplicate.

| Suggested order | Improvements | User benefit |
| --- | --- | --- |
| Complete | 1–7 | Protect local work, rehearse recovery, clarify sync results, check credential access and warn before locking |
| First | 8 | Avoid duplicate notes and credentials after a lost response |
| Then | 9–10 | Make diagnostics and exports easier to review for private data |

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

### 8. Reconcile uncertain saves before retrying

A lost response can leave the user unsure whether a write succeeded. Give each new note or credential submission a unique operation ID. Record the ID and result reference in the same transaction, with bounded retention. After a lost response, check the operation status before offering another submission. Store only the reference and outcome.

**Acceptance check** — Drop the response immediately after a successful insert. Retrying the same operation yields one record. Two deliberate submissions with different IDs remain distinct.

### 9. Offer a private diagnostic summary

Extend [Health](src/app/api/health/route.ts) with a local **Copy diagnostic summary** preview in Recovery. Allow only the app version, platform, migration status, backup age, recent error codes, and aggregate counts. Exclude raw messages, paths, account and repository names, request bodies, tokens, cookies, notes, and environment values. Follow the [security policy](SECURITY.md) and [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude).

**Acceptance check** — Seed recognizable synthetic values in every excluded field. None appears in the preview or copied text. Copying requires an explicit action and sends no report.

### 10. Add a privacy preview for catalogue exports

The [exporter](src/server/catalogue-export.ts) includes visibility, repository names, personal tags, and note counts. Show the full filtered row count, including other pages, and the number of private repositories. Offer **Public repositories only** and **Exclude personal tags**. Apply the same choices to CSV and JSON on the server.

**Acceptance check** — Export a filtered catalogue spanning two pages with public and private entries. Both formats match the preview, omit excluded data, and retain the existing CSV formula protections.
