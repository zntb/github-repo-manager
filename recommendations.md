# GitHub Repository Manager recommendations

The catalogue now includes a **Needs attention** view, sync filters, recovery actions, and a retry button scoped to the current results. Next, make long-running syncs recoverable after a restart. Add cross-platform release checks in parallel so the app's documented setup and recovery paths stay reliable.

## 1. Surface sync and connection problems

**Implemented.** The **Needs attention** view shows linked repositories with partial, failed, or deferred syncs, plus repositories flagged for access review. Use **All repositories** to find local-only entries. The **Last complete sync** filter distinguishes syncs completed within the last seven days, older syncs, and repositories with no completed sync. The view and filters use local data and can be bookmarked.

**Implemented.** Sync recovery uses structured failure codes. **Unlock vault** appears for locked sessions, **Check connection** for rejected credentials or permissions, and rate-limited repositories show the next eligible retry time in UTC when available. **Retry visible incomplete syncs** displays the selection count, retries only matching linked repositories with incomplete syncs, and refreshes the current filter URL.

**Implemented.** When GitHub gives an ambiguous response, **Review access** in the catalogue and bulk results jumps to the affected repository's linked credentials. The panel shows each credential's resource owner and gives users links to verify the repository on GitHub and manage connections. Browser tests cover the destination, returning to the filtered catalogue, and retries scoped to visible repositories. [Bulk sync browser tests](e2e/bulk-sync.spec.ts)

Current behavior is defined in [the catalogue page](src/app/page.tsx), [catalogue filters](src/lib/catalogue.ts), and [repository sync](src/server/github/sync.ts).

## 2. Make bulk sync recoverable

Bulk sync currently processes repositories sequentially within one request and writes the bulk summary at the end. Completed repositories can have updated snapshots when the process exits, while the bulk summary still reflects an earlier run.

Persist a run ID and the selected repository IDs before processing. Record each result as it finishes and show progress independently of the initiating page. Allow the user to cancel between repositories and resume pending work after a restart or vault unlock. Reuse the existing per-repository sync and credential checks. Store run state and outcome codes in SQLite, and acquire credentials through the active vault session when work resumes.

**Acceptance check.** Stop the server after the first repository finishes, restart, and verify that the UI shows the completed item and resumes only pending items after unlock. Verify that two tabs cannot start duplicate work and that vault expiry pauses the remaining work with a clear recovery action.

See [the bulk sync service](src/server/github/bulk.ts), [the sync endpoint](src/app/api/sync/route.ts), and [existing retry coverage](e2e/bulk-sync.spec.ts).

## 3. Make local failures and recovery easier to handle

- **Add a recovery screen for unexpected page failures.** Offer a retry or a route back to the catalogue. For database startup failures, give the user a specific action for a locked file, an inaccessible path, or a failed migration. Keep the existing database available for recovery.
- **Preserve edits when a save fails.** Verify that notes and setup metadata remain editable after a rejected request or vault timeout. Add an unsaved-changes indicator where navigation would discard an edit. Keep secret inputs out of browser storage and diagnostic output.
- **Expose backup status.** Start by showing the active database path and the last verified backup timestamp when available. Add a **Create backup** action using the existing SQLite backup workflow. Keep restore as a stop-and-restore workflow into a new database path, with instructions for opening and checking the restored copy.

**Acceptance check.** Simulate a failed save, a read-only database location, and a damaged backup. Each case gives the user a next step and preserves the existing catalogue. A valid restored copy opens with the passphrase in use when the backup was taken.

See [backup and restore](README.md#backup-and-restore), [the database command](scripts/database.ts), and [the restore browser test](e2e/backup.spec.ts).

## 4. Add release checks for realistic failures

Run clean install, typecheck, lint, unit tests, the production build, temporary-database startup smoke, and Chromium tests on Windows and Linux. This would cover the native SQLite dependency and platform-specific database paths. Add regression cases for a restart during active bulk sync, vault expiry during a save, and competing tabs. Extend the existing keyboard and narrow-screen tests to cover focus and screen-reader status announcements during errors and long operations.

Keep fixture-based GitHub tests as the regular release gate. Add an opt-in live check against authorized test repositories for import, commit sync, and stack detection. The build plan records Linux and live GitHub as unverified. [Build plan](build-plan.md#implementation-progress)

**Acceptance check.** A clean checkout passes the same release checks on both platforms. A failing check identifies the platform and workflow, with diagnostics that exclude credentials, environment values, and private repository content.

## 5. Add organization features as the catalogue grows

- **Saved views and favorites.** Let users name a filtered view and pin frequently used repositories. Reuse the existing URL filters so a saved view opens the same result set and can be bookmarked.
- **Personal tags.** Add local tags such as `client-work` and `follow-up` for organization beyond technology. Keep them editable offline and retain them through repository renames and sync.
- **Pagination for large catalogues.** The current page loads and filters the full catalogue. Measure first with representative volumes, then add server-side pagination with stable ordering if catalogue or bulk-result rendering becomes slow. Preserve filters, grouping, and back-button behavior.

See [the catalogue loader](src/server/catalogue.ts) and [the catalogue browser tests](e2e/catalogue.spec.ts).

## Review scope

This review used the source code, README, build plan, and existing tests. See [the catalogue unit tests](tests/catalogue.test.ts) and [the bulk sync browser tests](e2e/bulk-sync.spec.ts) for coverage of the implemented filters and view.
