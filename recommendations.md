# GitHub Repository Manager recommendations

The catalogue now includes sync and local data recovery, Windows and Ubuntu release checks, and tools for organizing repositories.

## 1. Surface sync and connection problems

**Implemented.** The **Needs attention** view shows linked repositories with partial, failed, or deferred syncs, plus repositories flagged for access review. Use **All repositories** to find local-only entries. The **Last complete sync** filter distinguishes syncs completed within the last seven days, older syncs, and repositories with no completed sync. The view and filters use local data and can be bookmarked.

**Implemented.** Sync recovery uses structured failure codes. **Unlock vault** appears for locked sessions, **Check connection** for rejected credentials or permissions, and rate-limited repositories show the next eligible retry time in UTC when available. **Retry visible incomplete syncs** displays the selection count, retries only matching linked repositories with incomplete syncs, and refreshes the current filter URL.

Bulk results display recovery actions from the same structured codes. Connection discovery errors also retain their failure code and any retry time.

**Implemented.** When GitHub gives an ambiguous response, **Review access** in the catalogue and bulk results jumps to the affected repository's linked credentials. The panel shows each credential's resource owner and gives users links to verify the repository on GitHub and manage connections. Browser tests cover the destination, returning to the filtered catalogue, and retries scoped to visible repositories. [Bulk sync browser tests](e2e/bulk-sync.spec.ts)

Current behavior is defined in [the catalogue page](src/app/page.tsx), [catalogue filters](src/lib/catalogue.ts), and [repository sync](src/server/github/sync.ts).

## 2. Make bulk sync recoverable

**Implemented.** SQLite stores the run ID, selected repositories, and per-repository outcomes. Connection discovery saves its progress after each connection. Each repository's result is saved with its updated snapshot, and the catalogue shows progress from any tab.

After a server restart or vault expiry, unlock the vault and choose **Resume bulk sync** to continue this run's pending work. **Cancel bulk sync** lets the current item finish and cancels the rest. The app allows one unfinished bulk run at a time.

Browser tests stop the server after the first result, check the saved result after restart, and verify that resume processes only pending work. They also cover duplicate starts from another tab, vault expiry, and cancellation between repositories.

See [the bulk sync service](src/server/github/bulk.ts), [the sync endpoint](src/app/api/sync/route.ts), and [existing retry coverage](e2e/bulk-sync.spec.ts).

## 3. Make local failures and recovery easier to handle

- **Implemented.** Unexpected page failures offer **Try again** and a route back to the catalogue. Startup errors identify a locked file, an inaccessible path, a failed migration, or a damaged catalogue and give a next step.
- **Implemented.** Notes and setup metadata stay editable after a rejected save. Unsaved fields show an indicator and prompt before following a same-tab app link or unloading the page. Secret fields clear on submission. A vault-expiry message can open the vault in another tab while the metadata draft stays open.
- **Implemented.** **Recovery** shows the active database path and the last verified managed backup. **Create backup** uses the SQLite backup workflow, and **Verify backup** checks the latest copy for damage. Restore instructions keep the original catalogue and direct recovery into a new path.

If the newest backup fails verification, Recovery still shows the previous verified copy and its path. Verification accepts backups from supported older catalogue versions that can be upgraded during restore.

Browser checks exercise a rejected save, vault expiry, a read-only catalogue, and a damaged backup. The restore check opens a valid restored copy and unlocks it with the original passphrase.

See [backup and restore](README.md#backup-and-restore), [the database command](scripts/database.ts), and [the restore browser test](e2e/backup.spec.ts).

## 4. Add release checks for realistic failures

**Implemented.** The release workflow checks a clean install, typecheck, lint, unit tests, production build, temporary-database startup, and Chromium on Windows and Ubuntu. Browser fixtures cover restart during active bulk sync, competing starts from two tabs, vault expiry during an in-flight save, keyboard focus, and live status markup on narrow screens. [Release workflow](.github/workflows/release-checks.yml)

**Implemented.** Run `npm run test:live` with an authorized test repository and a read-only fine-grained token to verify import, commit sync, and stack detection in a temporary catalogue. The regular release checks use synthetic fixture data. Live diagnostics identify the platform and failing stage without printing credentials or repository contents. [Verification instructions](README.md#verification)

Clean copies passed the release suite on Windows and Ubuntu 26.04 under WSL, with the current unit and Chromium suites passing on each platform. The workflow runs those suites, so this paragraph does not repeat their counts. Actionlint validated the workflow. The opt-in verifier passed against the fixture, and a live GitHub run awaits an authorized test token and repository.

## 5. Add organization features as the catalogue grows

- **Implemented.** Save a named view from the applied filters, sort, and grouping. Saved links can be bookmarked. Favorites pin frequent repositories first and have their own view.
- **Implemented.** Personal tags are editable offline in each repository's Overview. Search and filter by personal tag independently of detected stack. Favorites and tags are stored by local repository ID and survive GitHub renames and sync.
- **Implemented.** The catalogue and bulk report each render up to 50 rows per page. Page links preserve filters, grouping, and the other list's position. Visible retries use the current catalogue page, and the bulk retry action still covers the full report.

On a local Windows production build, each synthetic catalogue contained the same number of repositories and bulk results. The table shows the median of three measured loads after a warm-up.

| Repositories and bulk results each | Load before | Load after | Initial HTML before | Initial HTML after |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 118 ms | 91 ms | 420 KB | 334 KB |
| 1,000 | 433 ms | 97 ms | 3.73 MB | 334 KB |
| 5,000 | 3.13 s | 0.18 s | 18.48 MB | 334 KB |

At 5,000 rows, the bulk status response dropped from 875 KB to 9.4 KB. [Catalogue loader](src/server/catalogue.ts) · [Organization browser tests](e2e/catalogue-organization.spec.ts)

## Review scope

This review used the source code, README, build plan, and existing tests. See [the catalogue unit tests](tests/catalogue.test.ts) and [the bulk sync browser tests](e2e/bulk-sync.spec.ts) for coverage of the implemented filters and view.
