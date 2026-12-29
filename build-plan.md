# GitHub Repository Manager build plan

## Goal and scope

Build a single-user GitHub repository catalogue in the desktop browser with Next.js 16 App Router, strict TypeScript, and SQLite. A local Node.js server serves the application on `127.0.0.1`. Users connect GitHub credentials, preview and selectively import accessible repositories, and maintain local notes, setup instructions, and encrypted environment values. Local browsing and non-secret edits work offline. An unlocked vault also supports offline secret operations. GitHub access is read-only and sync is user-initiated.

The [implementation prompt](github-repository-manager-implementation-prompt.md) defines the release requirements. Scheduled sync, clone and pull, remote mutations, cloud hosting, multi-user access, plaintext credential export, automatic `.env` generation, and reading local `.env` files are out of scope.

## Workflow for every step

1. Complete the step's tasks in order, preserving the behavior and data delivered by earlier steps.
2. Add at least one Vitest test and at least one Playwright test or regression case for the step. Run the new tests in isolation to check their behavior and diagnose failures.
3. Run the full gate from the repository root in this order. Step 01 establishes these commands.

   | Check | Command |
   | --- | --- |
   | TypeScript | `npm run typecheck` |
   | ESLint | `npm run lint` |
   | Vitest | `npm run test:unit` |
   | Playwright | `npm run test:e2e` |
   | Production build | `npm run build` |

4. Fix failures, rerun affected tests, then repeat the full gate against the final implementation diff. Review the diff and run `git diff --check`. Commit the implementation, tests, and any migrations only after all checks pass. Push the implementation commit to the agreed branch.
5. After the fixes pass and the implementation push succeeds, mark the step complete in the progress log below. Record the date, implementation commit SHA, checks run, and any platform or live behavior still unverified. Commit the `build-plan.md` update separately and push it to the same branch. The step is complete when both commits are published.

Use temporary SQLite instances, synthetic secrets, a controllable clock where needed, and deterministic GitHub fixtures. Playwright runs the app on loopback with isolated state and a server-side fixture transport. The real client still constructs and validates requests in the fixture-backed tests that exercise the outbound boundary. Keep production independent of test fixtures. No automated test requires a real PAT or a live GitHub API call.

## 01 — Scaffold the local application and test commands

- [x] Confirm the implementation branch and push destination. The destination is `zntb/github-repo-manager` on `main`.
- [x] Pin a compatible supported Node.js LTS, Next.js 16, strict TypeScript, ESLint, Vitest, Playwright, Drizzle ORM, and `better-sqlite3`. Commit the npm lockfile. Verify the native driver and browser installation path on Windows and Linux or record the unavailable environment.
- [x] Add a minimal catalogue shell with accessible navigation. Configure loopback binding for development and production, a Node runtime for native dependencies, local assets, and disabled telemetry. Set up the gate commands and a test transport that can simulate responses, network failures, and delays. Keep temporary databases, credentials, logs, and test artifacts out of Git. [Next.js deployment](https://nextjs.org/docs/app/getting-started/deploying)
- **Vitest** — Verify test transport routing and isolation, including an unexpected request that fails without outbound traffic.
- **Playwright** — Start the app using the loopback configuration and open the catalogue shell with keyboard navigation.

## 02 — Add the SQLite migration foundation

- [x] Resolve a user-specific application-data path on Windows and Linux and support a documented local override. Open SQLite with foreign keys, WAL, and a busy timeout. Keep DB, WAL, SHM, and local configuration out of the source tree by default and ignored if overridden into it.
- [x] Check in migrations. Start with vault, secret, account, credential, repository, and repository-credential tables. Use stable local record IDs for secret binding and unique GitHub node IDs for account and repository identity. Require unique repository/credential pairs and foreign-key relationships. Extend the schema additively in the steps that need sync snapshots, stack data, notes, and setup profiles.
- [x] Define explicit server-side persistence and response types. Make initialization and migrations safe to rerun. Keep SQLite and data access modules server-only.
- **Vitest** — Apply fresh migrations, reopen and migrate a seeded database, reject duplicate IDs and invalid foreign keys, and check the SQLite connection settings.
- **Playwright** — Launch against a fresh path override and reach the empty catalogue after migration. Restart against the same path and verify the catalogue still opens.

## 03 — Implement vault initialization, sessions, and request guards

- [x] Implement versioned scrypt parameters, random salt, and a random AES-256 data key wrapped by the passphrase-derived key. Use fresh AES-GCM nonces and record-and-field identity as authenticated data. Persist the encrypted envelope and encrypted secret records. Keep unlocked key material server-side in memory. Confirm the scrypt parameters against current guidance on implementation. [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) · [OWASP cryptographic storage](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)
- [x] Add guarded vault initialization, unlock, and lock via POST. Require the exact configured loopback Host and same origin on sensitive and state-changing routes. Use an opaque, short-lived, HTTP-only, SameSite=Strict cookie compatible with the documented HTTP loopback origin. Apply no-store to sensitive responses and clear sessions on explicit lock, idle expiry, or restart. Keep server modules server-only and expose no cross-origin API.
- [x] Build vault status, initialization, and unlock controls with accessible errors and focus behavior. Let local read screens render while locked.
- **Vitest** — Cover wrong passphrases, nonce uniqueness, authenticated-data mismatch, tampered ciphertext, expiry, server restart, and rejected Host/Origin checks.
- **Playwright** — Initialize, lock, attempt a wrong passphrase, unlock correctly, and verify a restart relocks the vault while leaving the catalogue usable.

## 04 — Implement the GitHub client and connect credentials

- [x] Create one server-only typed REST client with per-operation GET allowlists. Pin a supported API version and validate response shapes. Use timeout and bounded redirects. Validate the HTTPS `api.github.com` origin and endpoint before every request, including redirects and pagination, and use tokens solely in the Authorization header. Validate browser-facing GitHub links separately. Sanitize upstream errors and logs. Apply this boundary when expanding the allowlist for commits and stack evidence later. [GitHub REST best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api)
- [x] Validate each token with `GET /user` and check its configured personal or organization discovery route. Upsert the account by stable GitHub user node ID. Store the label, resource-owner scope, validation status, and encrypted token separately. Require a vault session and keep token values out of credential responses.
- [x] Build the connection form and list. Explain fine-grained PAT setup, Metadata read and Contents read, repository selection, additional token scopes, approval, and observed access. Translate expired, restricted, and pending-approval cases into actions backed by the available evidence. [GitHub token setup](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) · [GitHub repository endpoints](https://docs.github.com/en/rest/repos/repos)
- **Vitest** — Cover account identity across logins and resource owners, invalid response shapes, timeout, allowed GET requests, off-host or disallowed redirects, and credential response redaction.
- **Playwright** — Connect two distinct logins and add personal and organization credentials for one login. Verify separate credential labels and a recoverable validation failure.

## 05 — Discover repositories and import explicit selections

- [x] Paginate authenticated-user or configured-organization repository discovery via validated GitHub Link URLs. Keep selection across pages and expose owner, visibility, credential, already-imported state, and accessible loading, empty, retry, and error states.
- [x] Add direct lookup by validated `owner/repository` or `github.com` repository URL and construct the API request from parsed components. Discovery only previews results. Revalidate selected repository identity and access under the selected credential before importing.
- [x] In one transaction per imported record, upsert by GitHub repository node ID and link the credential with its access outcome. Update remote names and ownership on rename or transfer. Preserve other links and local data. Persist description, visibility, verified web link, archived and fork flags, default branch, GitHub creation, modification, and pushed timestamps. [GitHub repository endpoints](https://docs.github.com/en/rest/repos/repos)
- **Vitest** — Cover pagination and off-host links, invalid lookup input, selection enforcement, cross-credential deduplication, and rename or transfer without losing local fields.
- **Playwright** — Preview across pages, verify the catalogue stays empty before import, import only selected rows, and reimport a renamed repository via a second credential without adding a duplicate.

## 06 — Deliver catalogue search, sorting, grouping, and overview

- [x] Add local search, account and owner filters, visibility and stack filters, and grouping by effective primary stack. Implement ascending and descending sort for name, GitHub creation date, effective primary stack, and Modified using GitHub `updated_at`. Define consistent null placement and a stable repository identity tie-breaker.
- [x] Show visibility, primary stack, tags, access state, and latest sync status. Use Unclassified until a classification exists. Create the detail shell and Overview with distinct labels for creation, modification, push, latest default-branch commit, local edit, and sync dates. Store UTC and display local time. Render unknown and never-synced states explicitly.
- [x] Verify keyboard navigation and accessible labels for controls, filters, and navigation. Keep catalogue queries local while GitHub is unreachable or the vault is locked.
- **Vitest** — Exercise both directions for all four sorts, ties, nulls, grouping, search, and intersecting filters.
- **Playwright** — Browse and filter imported repositories with a locked vault and simulated offline GitHub. Verify sorting, navigation to Overview, and labelled dates.

## 07 — Add offline notes and permanent local removal

- [x] Add migrated note storage and create, edit, and delete multiple plain-text notes per repository with title, body, and timestamps. Update the local edit timestamp independently of remote metadata. Render user and GitHub text as data.
- [x] Add explicit confirmation for permanent local repository removal. Use a single transaction to delete dependent links, repository-scoped validators, notes, setup data, stack overrides, and repository secrets as those features land. Preserve the account and credentials. Extend removal tests when new dependent tables are introduced.
- **Vitest** — Verify note validation, persisted timestamps, transactional cascade and rollback, and preservation of shared credential records.
- **Playwright** — With GitHub offline and the vault locked, create, edit, and delete notes. Cancel local removal, then confirm it and verify catalogue and detail behavior.

## 08 — Add structured setup profiles and encrypted values

- [x] Add named per-repository profiles, installation and development commands, runtime names and versions, and environment variable records. Enforce unique profile labels per repository and unique validated variable names per profile in SQLite and at input boundaries. Label example values as non-secret placeholders. Render commands as copyable plain text.
- [x] Store an actual value in a separate encrypted secret record. Require unlock for saving, revealing, or copying it. Use a same-origin POST and a no-store response for one deliberate reveal or copy. Show presence metadata in ordinary responses, mask by default, and clear the rendered value on view close or vault lock, including idle expiry. Delete orphaned secrets transactionally.
- **Vitest** — Cover validation and uniqueness, atomic secret changes and deletion, masked DTOs, locked access rejection, and no-store responses.
- **Playwright** — Create Development and Production profiles offline, edit commands and runtime versions, save an actual value, and verify reveal, copy, remasking, and local operations while GitHub is offline.

## 09 — Add the stack taxonomy and manual overrides

- [x] Define normalized tags, effective primary precedence, framework-over-language ranking, deterministic ties and monorepo behavior, and the Unclassified fallback. Persist detected primary, tags, compact evidence, detector version, source SHA, and scan status separately from user overrides.
- [x] Implement manual primary, tag additions, suppressions, and reset in the Stack tab. Keep the effective primary in the visible tags when applicable. Update catalogue filters, groups, and sorting from the same effective stack calculation. Surface stale and partial evidence states when present.
- **Vitest** — Cover normalization, precedence, visibility of the effective primary, additions and suppressions, reset, deterministic ranking, and preservation during reimport.
- **Playwright** — Override and reset a stack offline, verify catalogue placement, and check that manual tags survive reimport with a different credential.

## 10 — Manage credential replacement, preference, and disconnect

- [x] Add replacement that validates the token against the original stable account ID and configured discovery path before atomically updating encrypted storage. Reset credential access state and invalidate credential-scoped HTTP validators and snapshots. Assign each credential a revision for stale sync-write guards.
- [x] Add optional per-repository credential preference, with last success as the default priority. On local disconnect remove the encrypted token and access links, and keep the repository, annotations, and other linked credentials. Display local-only status when the last link is removed. Explain that terminal access outcomes reflect what GitHub confirmed and that disconnect only removes local access.
- **Vitest** — Reject replacement for a different account, verify validator invalidation and revision changes, and cover link isolation and local-only transitions.
- **Playwright** — Replace a credential, set a preferred link, disconnect credentials one at a time, and verify the surviving link and final local-only record retain its notes.

## 11 — Implement single-repository metadata and commit sync

- [x] Add a guarded POST sync action that requires vault unlock. Fetch and validate metadata, then request at most one commit for the reported default branch. Store SHA, first-line subject, nullable committer timestamp, and a verified link. Retry after a metadata refresh if the branch disappears mid-sync. Treat a confirmed empty repository as a successful empty state. Preserve verified commit data as stale when GitHub cannot confirm its replacement. [GitHub commit endpoints](https://docs.github.com/en/rest/commits/commits)
- [x] Stage network reads outside write transactions, then commit coherent snapshots and checked timestamps atomically. Model partial results, last attempt, and last successful complete sync separately. Serialize or coalesce overlap per repository and guard writes against replacement, disconnect, or deletion. Limit writes to remote and detector data so concurrent local edits survive.
- [x] Add persistent status to Overview and the catalogue. Record per-credential outcomes. Try the explicitly preferred link or last successful link first. Fall back only for credential-scoped authentication, permission or ambiguous access failures, or a credential-specific cooldown. Handle 401, 403, 404, 409, 429, 5xx, timeout, and offline conditions with sanitized outcomes. Preserve records and access links when availability cannot be confirmed.
- **Vitest** — Cover branch rename, confirmed empty and ambiguous failures, concurrency and stale credential revisions, null commit timestamps, fallback order, and a local edit during sync.
- **Playwright** — Refresh a seeded repository, verify metadata and commit outcomes, and save a note while a delayed sync is in flight.

## 12 — Scan stack evidence at the commit SHA

- [x] Extend the client to read allowlisted manifests and markers at the exact SHA. Define explicit file, byte, depth, and request budgets. Scan the root and bounded workspace directories such as `apps` and `packages`. Parse safe data formats without executing repository code. Use language data only as a lower-confidence fallback and record its provenance separately from SHA-scoped evidence. Never request `.env` files or persist raw manifests. [GitHub contents endpoints](https://docs.github.com/en/rest/repos/contents)
- [x] Implement versioned rules for Next.js and TypeScript, React and JavaScript, Laravel and PHP, Python, Rust, Go, and Solidity using dependencies and markers such as `tsconfig.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, and `foundry.toml`. Store compact match reasons. Mark malformed, oversized, truncated, or inaccessible evidence partial.
- [x] Publish stack outputs with the actual source SHA, detector version, and scan status. Keep previous verified evidence with a stale marker when the new scan cannot replace it. Skip recomputation for an unchanged SHA only when the prior scan completed at the current detector version. Preserve manual tags and overrides.
- **Vitest** — Cover each stack fixture, monorepo ties, malformed and oversized inputs, bounds, SHA integrity, and changed version or partial scan at an unchanged SHA.
- **Playwright** — Sync a multi-stack repository, inspect evidence and partial/stale states, and verify manual overrides persist through rescanning.

## 13 — Add HTTP validators, bounded retries, and bulk sync

- [x] Scope ETags and reusable snapshots to credential revision, endpoint, and request representation. Use 304 as a successful check only when its matching snapshot is reusable. Retry without the validator when the snapshot is missing and bound the retry. Check invalidation on rotation and disconnect.
- [x] Process bulk refresh sequentially or with a documented tight limit. Honor `Retry-After` and rate-limit reset guidance, apply bounded backoff to transient failures, and defer affected work without retrying indefinitely. Reuse single-repository concurrency and write guards.
- [x] Add a guarded bulk POST and a summary with persisted, sanitized per-repository outcomes and retry controls. Distinguish complete, partial, failed, and deferred work. Assert every outbound request uses an approved GET route, including followed links and redirects. [GitHub REST best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api)
- **Vitest** — Cover 304 with and without a snapshot, credential isolation, spacing and backoff with a fake clock, rate-limit deferral, and mixed outcomes.
- **Playwright** — Run a bulk sync with successful, partial, and deferred rows, restart to confirm persisted outcomes, and retry eligible failures.

## 14 — Rotate the vault passphrase and verify secret boundaries

- [x] Add passphrase change with old-passphrase verification and atomic rewrapping of the existing data key. Invalidate other sessions and refresh the active session safely. Verify pre-existing PATs and actual values remain usable with the new passphrase.
- [x] Audit route guards, cookie expiry, server-only imports, and cache policy. Verify fixture secrets never appear in SQLite or WAL, logs, URLs, error payloads, ordinary responses, prerendered pages, search data, or browser storage. Verify off-host links never receive authorization and outbound requests never include local notes or environment values.
- [x] Document that forgotten passphrases cannot unlock ciphertext. Explain local recovery limits, clipboard exposure, and the effects of a compromised machine.
- **Vitest** — Verify rewrap atomicity, old-passphrase rejection, session invalidation, authorization and response redaction, and raw SQLite/WAL scans for fixture plaintext with live WAL content.
- **Playwright** — Change the passphrase, verify a second session locks, reopen with the new passphrase, and exercise denied cross-origin requests, no-store secret responses, and masking after expiry.

## 15 — Deliver SQLite-consistent backup and restore

- [x] Add a documented local backup command using the SQLite backup API. Verify it captures committed writes with WAL active and contains local metadata and encrypted secret records.
- [x] Add a restore workflow targeting a stopped application and clean data directory. Validate the backup, run integrity checks, and apply checked-in migrations without racing a live writer. Verify restored annotations and vault access with the original passphrase.
- **Vitest** — Back up a database with live WAL writes, restore to a fresh path, apply migrations to an older fixture, and verify referential integrity and encrypted secret round trips.
- **Playwright** — Launch against a restored database, browse restored notes and setup, and unlock and reveal one fixture value with the original passphrase.

## 16 — Verify release readiness and document setup

- [x] Finish README instructions for Windows and Linux, supported Node and native prerequisites, loopback development and production commands, cookie behavior, fine-grained PAT scopes and approval, storage overrides, vault recovery, backup and restore, and the meanings of dates, access states, and sync outcomes.
- [x] Verify clean installation, migrations, tests, the production build, and production loopback startup. Check keyboard navigation and accessible empty, loading, error, offline, and locked states across the catalogue, import, and detail views. Exercise every visible action.
- [x] Document the checks actually run and any unverified platform or live GitHub behavior. If authorized test credentials are available, perform an optional read-only live smoke test for one personal and one organization repository. Otherwise record live access as unverified. Deliver runnable source, migrations, fake fixtures, and operational documentation.
- **Vitest** — Run a release regression that seeds and upgrades a temporary database and verifies the persisted catalogue, notes, and encrypted records still load.
- **Playwright** — Cover connect, discover, select, import, annotate, and resync without losing local changes. Smoke-test the built app on loopback using a separate test database. Run this smoke test after the build and before committing.

## Implementation progress

| Date | Step | Implementation commit | Verification and remaining gaps |
| --- | --- | --- | --- |
| 2026-12-01 | 01 | `7492608` | TypeScript, ESLint, 2 Vitest tests, 1 Chromium Playwright test, production build, and diff check passed. The Windows native SQLite driver loaded and ran a query. Linux setup remains unverified because WSL access was denied. |
| 2026-12-01 | 02 | `4eb12ad` | TypeScript, ESLint, 4 Vitest tests, 2 Chromium Playwright tests, production build, and diff checks passed on Windows. The browser test restarted against the same SQLite file. |
| 2026-12-01 | 03 | `bc2c629` | TypeScript, ESLint, 8 Vitest tests, 3 Chromium Playwright tests, production build, and diff checks passed. Verified wrong passphrase rejection, explicit lock, session expiry, and restart. |
| 2026-12-01 | 04 | `7be06cc` | TypeScript, ESLint, 11 Vitest tests, 4 Chromium Playwright tests, production build, and diff checks passed. Browser fixtures covered two logins and two scopes for one login. |
| 2026-12-01 | 05 | `b926dcf` | TypeScript, ESLint, 13 Vitest tests, 5 Chromium Playwright tests, production build, and diff checks passed. Verified preview-only discovery, across-page selection, direct lookup, and stable-ID reimport. |
| 2026-12-01 | 06 | `6a455e8` | TypeScript, ESLint, 18 Vitest tests, 6 Chromium Playwright tests, production build, and diff checks passed. Verified sorting, grouping, filters, and overview navigation against an offline GitHub fixture. |
| 2026-12-01 | 07 | `0e1d022` | TypeScript, ESLint, 19 Vitest tests, 7 Chromium Playwright tests, production build, and diff checks passed. Verified offline note edits and transactional deletion including rollback. |
| 2026-12-01 | 08 | `1cba347` | TypeScript, ESLint, 20 Vitest tests, 8 Chromium Playwright tests, production build, and diff checks passed. Verified offline setup, no-store secret reads, clipboard copy, masking, and dependent secret deletion. |
| 2026-12-01 | 09 | `19fae91` | TypeScript, ESLint, 22 Vitest tests, 10 Chromium Playwright tests, production build, and diff checks passed. Browser tests use the compiled app and verify manual overrides, reimport preservation, and disabled credential forms before hydration. |
| 2026-12-01 | 10 | `ad1db1a` | TypeScript, ESLint, 23 Vitest tests, 11 Chromium Playwright tests, production build, and diff checks passed. Verified credential revisions, validator invalidation, preference, and note preservation after disconnect. |
| 2026-12-01 | 11 | `5b2d21e` | TypeScript, ESLint, 26 Vitest tests, 12 Chromium Playwright tests, production build, and diff checks passed. Verified concurrent local edits, credential fallback and revision guards, branch changes, empty repositories, and preservation of stale commits. |
| 2026-12-01 | 12 | `e404f03` | TypeScript, ESLint, 29 Vitest tests, 13 Chromium Playwright tests, production build, and diff checks passed. Verified practical technology signals, bounded reads, version-aware reuse, and stale evidence after a partial scan. |
| 2026-12-01 | 13 | `d9e96e7` | TypeScript, ESLint, 33 Vitest tests, 14 Chromium Playwright tests, production build, and diff checks passed. Verified 304 reuse and recovery, credential-scoped validators, bounded retry, rate-limit deferral, and restarting and retrying a mixed bulk result. |
| 2026-12-01 | 14 | `fba267f` | TypeScript, ESLint, 34 Vitest tests, 15 Chromium Playwright tests, production build, and diff checks passed. Verified rewrap, session invalidation and expiry, cross-origin rejection, sanitized responses and logs, and raw SQLite and WAL files. |
| 2026-12-01 | 15 | `56c236c` | TypeScript, ESLint, 36 Vitest tests, 16 Chromium Playwright tests, production build, and diff checks passed. Restored committed WAL data, upgraded a legacy backup, and opened encrypted data with the original passphrase. |
| 2026-12-01 | 16 | `c971c62` | Windows x64 Node 24.22.1 and npm 11.19.1 passed clean npm ci, SQLite load, TypeScript, ESLint, 37 Vitest tests, 17 Chromium Playwright tests, production build, diff checks, and standard production startup smoke. Linux remains unverified because WSL access was denied and Docker was unavailable. Live GitHub access remains unverified because no authorized PAT was supplied. |

## Credential privacy follow-up

The browser sends typed credentials only to the loopback API, refuses redirects, clears submitted secret fields, and requests that the browser skip autofill. The local vault passphrase stays on-device. The server sends a GitHub token only to GitHub’s API for authentication, as approved.

Implementation commit `2aa600e`. TypeScript, ESLint, 38 Vitest tests, 17 Chromium Playwright tests, the production build, diff checks, and the startup smoke passed on Windows. The browser checks covered same-origin requests, credential field clearing, no-store responses, storage, and cookies.

## Verified snapshots before upgrades

On 2026-12-28, commit `a856597` completed [recommendation 1](recommendations.md). A populated catalogue now requires a verified SQLite snapshot before migration. Recovery supports a retry in the default folder or an existing folder chosen for this upgrade.

Windows checks passed for TypeScript, ESLint, 91 Vitest tests, the production build, startup smoke, and 41 Playwright tests (39 Chromium, one Firefox smoke, one WebKit smoke). The dependency audit reported zero vulnerabilities. The staged diff passed whitespace checks.

The tests restored a vault-only catalogue and a committed note while an older reader remained open. They also confirmed that failed writes and failed verification preserve the prior schema, and that recovery and health requests leave a failed upgrade paused. Linux was not run locally. GitHub tests used fixtures because an authorized live test token and repository were unavailable.

## Conflicting edits in multiple tabs

On 2026-12-28, [recommendation 2](recommendations.md) added revision checks to notes, setup profiles, commands, runtimes, and environment variables. Migration `0016_edit_revisions` gives existing records revision 1. The upgrade test verified that notes, setup data, and encrypted values remain readable.

The [two-tab tests](e2e/edit-conflicts.spec.ts) confirmed that a second save preserves both the first save and the open draft. They covered comparison, loading the latest version, separate note copies, stale deletes, profile renames, and fresh entry after an actual value changed. At a 375-pixel viewport, pressing Enter on **Save as new note** recovered a draft after another tab deleted the original.

Windows checks passed for TypeScript, ESLint, 91 Vitest tests, the production build, startup smoke, and 45 Playwright tests (43 Chromium, one Firefox smoke, one WebKit smoke). The dependency audit reported zero vulnerabilities. The release upgrade test now uses the same 15-second timeout as the backup tests after exceeding five seconds during parallel checks. Linux was not run locally. GitHub tests used fixtures because live credentials and a test repository were unavailable.

## Recovery from an older backup

On 2026-12-28, [recommendation 3](recommendations.md) added per-copy verification and temporary restore rehearsals to [Recovery](README.md#try-restoring-an-older-backup). The optional vault check tests the passphrase from the backup date without changing the active vault session.

The [backup tests](tests/backup.test.ts) verified that rehearsal preserves the backup bytes and leaves the active catalogue unchanged, including when a backup predates the notes table. The [browser tests](e2e/backup.spec.ts) covered a damaged or missing newest file, a rejected path in place of a managed ID, record counts, and returning to newer notes in the original catalogue. A keyboard check at a 375-pixel viewport used the older copy after passphrase rotation and confirmed the active vault remained locked.

Windows checks passed for TypeScript, ESLint, 93 Vitest tests, the production build, startup smoke, and 46 Playwright tests (44 Chromium, one Firefox smoke, one WebKit smoke). The four backup scenarios also passed with additional failure assertions. The dependency audit found zero vulnerabilities. The rollback test now allows 15 seconds for its two upgrade attempts after exceeding five seconds during parallel checks. Linux was not run locally. GitHub tests used fixtures because live credentials and a test repository were unavailable.

## Bulk sync selection preview

On 2026-12-28, [recommendation 4](recommendations.md) added a [live selection preview](README.md#preview-the-sync-selection) and **Use filtered account**. Before creating a run, the server checks the selected accounts, their credentials and their repository links in the same transaction. The run records the selected account IDs so a new connection cannot expand a paused run to another login.

The [browser tests](e2e/bulk-sync.spec.ts) counted two distinct repositories across two logins and three credentials, including a shared repository and a credential with no links. Pressing Enter on **Use filtered account** limited discovery, fallback access and retries to one login. At a 375-pixel viewport, disconnecting an account prevented a stale submission. The remaining checkbox stayed available for review. [Unit tests](tests/sync.test.ts) verified that a stale selection leaves the previous report intact and that resuming work honors the saved accounts.

Windows checks passed for TypeScript, ESLint, 96 Vitest tests, the production build, startup smoke, and 49 Playwright tests (47 Chromium, one Firefox smoke, one WebKit smoke). The dependency audit reported zero vulnerabilities. Linux was not run locally. GitHub tests used fixtures because an authorized live token and test repository were unavailable.

## Bulk sync reports and eligible retries

On 2026-12-28, [recommendation 5](recommendations.md) separated [the latest bulk run and the latest result per repository](README.md#read-bulk-results-and-retry). Migration `0017_bulk_report` records start times, login names and unchanged results. It recognizes earlier unchanged results and leaves unknown start times empty. A repository keeps its latest result when it loses its last credential and drops out of retries.

[Unit tests](tests/sync.test.ts) verified that retrying two of ten repositories produces two results in **This run** and ten in **Latest per repository**. They also checked that a deferred credential receives no early request, including during discovery. [Browser tests](e2e/bulk-sync.spec.ts) covered local retry times, selection changes, restart, and stale progress clearing after reconnection without a second submission. [Pagination checks](e2e/catalogue-organization.spec.ts) covered 120 results.

Windows checks passed for TypeScript, ESLint, 99 Vitest tests, the production build and 50 Playwright tests (48 Chromium, one Firefox smoke, one WebKit smoke). All 13 bulk sync and catalogue organization checks passed again on the final build, along with startup smoke. The dependency audit reported zero vulnerabilities. The historical sync upgrade test now allows 15 seconds after exceeding five seconds during concurrent browser tests. Linux was not run locally. GitHub tests used fixtures because an authorized live token and test repository were unavailable.

## Credential health and local disconnection

On 2026-12-28, [recommendation 6](recommendations.md) added [Check access and a disconnect preview](README.md#check-access-or-disconnect-a-credential). Migration `0018_credential_access` adds an optional record of the latest access check. Earlier credentials retain their listing result and validation time. File access starts unchecked and resets after token replacement.

The [upgrade test](tests/release.test.ts) verified that the original vault key can still read a saved token. [Credential tests](tests/credentials.test.ts) covered stale checks, changed links, rate limits and clearing the decrypted token buffer. [Browser tests](e2e/credential-management.spec.ts) confirmed that a denied file read leaves the successful listing visible, both local notes survive disconnection, and keyboard focus moves to the next credential or heading. At a 375-pixel viewport, importing a repository invalidated the open confirmation and the new preview showed the updated count.

Windows checks passed for TypeScript, ESLint, 100 Vitest tests, the production build, startup smoke and 53 Playwright tests (51 Chromium, one Firefox smoke, one WebKit smoke). The dependency audit found zero vulnerabilities. Linux was not run locally. GitHub tests used fixtures because an authorized live token and test repository were unavailable.

## Vault expiry warnings

On 2026-12-28, [recommendation 7](recommendations.md) added a [vault countdown, Lock now and in-place unlock](README.md#before-the-vault-locks). Each tab with a protected edit or running sync gives one dismissible warning in the last minute. The status endpoint supplies the server time and expiry. The server still enforces the 10-minute idle and 30-minute absolute limits.

[Session tests](tests/vault.test.ts) verified that polling leaves the deadline unchanged. [Browser tests](e2e/vault.spec.ts) opened two tabs through expiry, unlocked on the same repository and checked that secret fields stayed empty. A delayed reveal could not restore a value after locking. A tab with failed status requests cleared the entered token at its last known deadline without ending the server session. The [bulk sync test](e2e/bulk-sync.spec.ts) resumed the same run after unlocking on the report.

At 375 and 1150 pixels wide, the warning was readable and dismissible. The desktop warning fits below the lock control in the sidebar. A simulated lock failure displayed an error and a retry succeeded. Keyboard checks confirmed that opening the dialog focused the passphrase field and Escape returned focus to **Unlock**.

Windows checks passed for TypeScript, ESLint, 101 Vitest tests, the production build, startup smoke and 56 Playwright tests (54 Chromium, one Firefox smoke, one WebKit smoke). The dependency audit found zero vulnerabilities. Linux was not run locally. GitHub tests used fixtures because an authorized live token and test repository were unavailable.

## Reconcile uncertain saves

On 2026-12-28, [recommendation 8](recommendations.md) added [save checks for new notes and credentials](README.md#when-a-save-response-is-lost). Migration `0019_save_operations` stores the latest 1,024 outcomes. Each new record and its operation reference commit together. When a check cannot find a committed result, it closes the ID before allowing a new submission.

[Browser tests](e2e/save-operations.spec.ts) dropped responses after successful inserts, retried the same requests, submitted identical data with different IDs and checked recovery after a reload. Concurrent credential requests stored one encrypted record. A failed operation insert rolled back the account, credential and token. [Unit tests](tests/save-operations.test.ts) covered removal, delayed writes, invalid IDs and pruning.

Windows checks passed for TypeScript, ESLint, 104 Vitest tests, the production build, startup smoke and 60 Playwright tests (58 Chromium, one Firefox smoke, one WebKit smoke). The dependency audit found zero vulnerabilities. Linux was not run locally. GitHub tests used fixtures because an authorized live token and test repository were unavailable.

## Private diagnostic summary

On 2026-12-28, [recommendation 9](recommendations.md) added a [diagnostic preview](README.md#private-diagnostic-summary) to Recovery. The diagnostic view of Health builds the text from approved fields. It includes known codes from the last seven days of repository and bulk sync results and the age of the newest available verified backup. No migration was needed.

[Unit tests](tests/diagnostics.test.ts) covered code filtering, migration history, startup failures and backup age. [Browser tests](e2e/diagnostics.spec.ts) compared the local response, read-only preview and intercepted clipboard write with synthetic private data present. At 375 pixels wide, keyboard navigation reached Copy from the preview. Changing the catalogue before copying left the text unchanged. Clipboard denial selected the preview for manual copying. [Upgrade tests](e2e/backup.spec.ts) confirmed the preview kept a paused migration on hold.

Windows checks passed for TypeScript, ESLint, 107 Vitest tests, the production build, startup smoke and 62 Playwright tests (60 Chromium, one Firefox smoke, one WebKit smoke). The dependency audit found zero vulnerabilities. Linux was not run locally. GitHub tests used fixtures because an authorized live token and test repository were unavailable.

## Catalogue export privacy

On 2026-12-29, commit `8d8c868` completed [recommendation 10](recommendations.md). The [export preview](README.md#preview-a-catalogue-export) counts filtered matches across all pages. Both formats support public repositories only and removal of personal tags. The server checks the reviewed selection before creating the file. No migration was needed.

[Browser tests](e2e/catalogue-export.spec.ts) opened page two of 53 matches and verified the downloaded CSV and JSON files for all four combinations of privacy settings. They covered two private repositories, one internal repository, a filtered-out owner and spreadsheet formula protection. At 360 pixels wide, keyboard checks covered an empty public selection, a stale preview, retry and focus after closing. [Unit tests](tests/catalogue-export.test.ts) covered changes that preserve counts and CSV headers with no rows.

Windows checks passed for TypeScript, ESLint, 109 Vitest tests, the production build, startup smoke and 64 Playwright tests (62 Chromium, one Firefox smoke, one WebKit smoke). Separate Firefox and WebKit checks downloaded both formats with both restrictions enabled. The dependency audit found zero vulnerabilities. Linux was not run locally. GitHub tests used fixtures because an authorized live token and test repository were unavailable.
