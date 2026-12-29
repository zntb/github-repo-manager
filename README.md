# GitHub Repository Manager

A single-user catalogue for repositories from several GitHub accounts and organizations. The application runs on your desktop through a local Next.js and SQLite server. Browse and edit local data with GitHub unavailable. Unlock the vault for GitHub requests and actual environment values.

[Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security Policy](SECURITY.md) · [MIT License](LICENSE)

## Screenshots

The pictures use a temporary catalogue with synthetic fixture data. Run `node scripts/screenshots.mjs` after `npm run build` to make them again.

![Repository catalogue](docs/screenshots/catalogue.png)

The catalogue shows local repositories with stack, visibility, GitHub access, and sync status.

![Repository overview](docs/screenshots/repository-overview.png)

A repository overview keeps notes, setup profiles, tags, and sync details in one place.

| Import                                              | Connections                                             |
| --------------------------------------------------- | ------------------------------------------------------- |
| ![Import repositories](docs/screenshots/import.png) | ![GitHub connections](docs/screenshots/connections.png) |

| Vault                                | Backup and recovery                                   |
| ------------------------------------ | ----------------------------------------------------- |
| ![Vault](docs/screenshots/vault.png) | ![Backup and recovery](docs/screenshots/recovery.png) |

## Install

Use Node.js 24 LTS, version 24.22.1 or later in the 24.x line, and npm 11.19.1 or later. Run these commands from the repository root.

```text
npm ci
```

The pinned SQLite package ships binaries for common platforms. The project skips npm’s implicit SQLite rebuild and uses the bundled binary. [SQLite driver releases](https://github.com/WiseLibs/better-sqlite3/releases/tag/v13.2.0)

- If a custom Windows build is needed, install Python 3 and Visual Studio Build Tools with **Desktop development with C++**.
- If a custom Linux build is needed, install Python 3, `make`, and a C/C++ toolchain. On Debian or Ubuntu, `sudo apt-get install build-essential python3` provides them. [Native build prerequisites](https://github.com/nodejs/node-gyp#installation)

With the required toolchain installed, `npm --prefix node_modules/better-sqlite3 run build-release` builds a local binary. Run it from the project root.

## Run on your desktop

Development

```text
npm run dev
```

Production

```text
npm run build
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Both commands bind to `127.0.0.1`. Set `PORT` in your shell before starting to choose another port, then open the same loopback address with that port.

The app validates the loopback Host and requires the same origin for state-changing endpoints. The vault session cookie is HTTP-only, host-only, and SameSite=Strict. It uses local HTTP, so the cookie omits the Secure flag.

## Before the vault locks

Navigation shows whether the vault is locked and how much time remains. The server locks an idle session after **10 minutes** and ends every session within **30 minutes** of unlocking. Checking the countdown, typing and watching sync progress do not extend the session. Choose **Lock now** to close all unlock sessions immediately. Restarting the server also closes them.

During the final minute, a tab with a protected edit, a revealed value or a running sync shows one warning. Save setup drafts before time runs out. Dismissing the warning leaves the deadline unchanged. Locking hides setup values, closes those editors and clears secret inputs across tabs.

Choose **Unlock** in navigation or **Unlock vault** in the locked setup view or paused bulk run. Enter your passphrase to stay on the same page with the same filters. Saved actual values remain masked. Re-enter any unsaved secrets and choose **Resume bulk sync** when you’re ready to continue pending work.

## Connect and import

1. Initialize the vault or unlock it.
2. Create a [fine-grained personal access token](#fine-grained-github-token).
3. In **Connections**, enter a label, owner type, resource owner, and token. Use the same resource owner you selected in GitHub.
4. In **Import**, select the credential, discover repositories or look up a GitHub repository URL, and import the checked rows. Observed access depends on the token, selected repositories, and organization policy.

When the catalogue is empty, the catalogue shows these first three steps as a short guide. Each step links to Vault, Connections, or Import.

The app uses GitHub REST API GET requests. You can [check access or disconnect a credential](#check-access-or-disconnect-a-credential) in **Connections**.

## Check access or disconnect a credential

**Last checked** shows the time of the latest validation in your time zone. Adding or replacing a token checks the GitHub account and repository listing. A successful listing alone leaves file access unconfirmed.

Unlock the vault and choose **Check access** to test a saved token. The app checks the original GitHub account and lists up to 30 repositories. It samples one repository belonging to the resource owner, preferring a private one. At the latest default-branch commit it tries to read one supported project file, such as `package.json` or `go.mod`, up to 48 KiB in the repository root.

The result names the sampled repository and any file successfully read. Other repositories may have different permissions. An empty repository, a missing sample or an unsuitable file leaves file access unconfirmed. The check saves the outcome locally without importing repositories or storing file contents.

**Replace token** requires the original GitHub account and clears previous file checks. **Disconnect locally** shows how many repositories will become local-only and how many have another linked credential. An alternate credential may also need an access check. If the token or the impact changes before confirmation, open the preview again. Disconnecting removes the encrypted token and its links while keeping catalogue entries, notes and setup data.

The old token may still work elsewhere after either action. [Review your fine-grained tokens on GitHub](https://github.com/settings/personal-access-tokens) and [delete an unused token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#deleting-a-personal-access-token) when you are ready.

## Fine-grained GitHub token

The app needs two **repository permissions**.

| Permission | Access    | What the app uses it for                                                                                                                                                                                                                                                                                                          |
| ---------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Metadata   | Read-only | List repositories, look up repository details, and read the language breakdown used for fallback stack detection. [GitHub repository endpoints](https://docs.github.com/en/rest/repos/repos?apiVersion=2026-03-10)                                                                                                                |
| Contents   | Read-only | Read the latest default-branch commit and the repository files used for stack detection. [GitHub commit endpoints](https://docs.github.com/en/rest/commits/commits?apiVersion=2026-03-10#list-commits) · [GitHub contents endpoints](https://docs.github.com/en/rest/repos/contents?apiVersion=2026-03-10#get-repository-content) |

The app accepts only fine-grained tokens. It refuses a classic `ghp_` token and says so, so you can create a token that starts with `github_pat_`.

Leave account and organization permissions unset. The app can verify the signed-in GitHub account without an account permission. Leave all other repository permissions unset and both required permissions at **Read-only**. [GitHub account verification endpoint](https://docs.github.com/en/rest/users/users?apiVersion=2026-03-10#get-the-authenticated-user)

### Create the token

1. In GitHub, go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. You can also use the [token form with Contents read prefilled](https://github.com/settings/personal-access-tokens/new?name=GitHub%20Repository%20Manager&contents=read).
2. Give the token a name and choose an expiration. Under **Resource owner**, choose your GitHub account for personal repositories or the organization that owns the repositories. Create a separate token for each additional resource owner. [GitHub token setup](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token)
3. Under **Repository access**, choose **Only select repositories** and select the repositories to manage. Under **Permissions**, set **Contents** to **Read-only** and confirm **Metadata** is **Read-only**. GitHub may preselect Metadata.
4. Generate the token. Unlock the app’s vault and paste the token into **Connections → Fine-grained GitHub token**. The app stores it encrypted in local SQLite. The local server sends it over HTTPS to GitHub’s API for authentication.

### If a repository is missing

- **A private repository is missing from Import**. Check the token’s resource owner and repository selection, and confirm your GitHub account can access the repository. If an organization requires approval, a pending token can reach only public resources until approval. [GitHub organization approval](https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/managing-requests-for-personal-access-tokens-in-your-organization)
- **Import works, but commit or stack sync fails**. Check **Contents → Read-only** on the token. Then retry the sync. [GitHub fine-grained permission reference](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens?apiVersion=2026-03-10)

## Database location

| Platform | Default catalogue                                                                                                                                        |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows  | `%LOCALAPPDATA%\github-repo-manager\catalogue.sqlite3`                                                                                                   |
| Linux    | `$XDG_DATA_HOME/github-repo-manager/catalogue.sqlite3` when XDG_DATA_HOME is absolute. Otherwise `~/.local/share/github-repo-manager/catalogue.sqlite3`. |

Set `REPO_MANAGER_DB_PATH` before starting the app or using the database commands to select a local file. The path can contain spaces and a synced folder name such as `OneDrive - Contoso`. The app opens and writes the file there. The default `.backups` folder sits next to it. `tests/database.test.ts` and `e2e/paths.spec.ts` cover this.

```powershell
$env:REPO_MANAGER_DB_PATH = 'D:\Data\repo-manager\catalogue.sqlite3'
npm start
```

```sh
REPO_MANAGER_DB_PATH="$HOME/data/repo-manager/catalogue.sqlite3" npm start
```

Startup applies the checked-in migrations and uses foreign keys, WAL, and a busy timeout. It also runs `PRAGMA quick_check`, a fast form of the SQLite integrity check. If the check reports a problem, the catalogue shows a warning with the first messages and a link to Recovery. Keep catalogue files, sidecars, and backups in a private local directory.

## Vault recovery

The browser sends typed tokens and passphrases to the local server over loopback. The app clears submitted secret fields, requests that the browser skip autofill, and keeps plaintext out of browser storage. The browser holds an opaque session cookie. Browser password managers and extensions may ignore autofill settings or record what you type, so disable those features for the loopback origin if you need that protection.

The vault passphrase stays on-device. The local server stores GitHub tokens as encrypted SQLite records and sends them only to `https://api.github.com` over HTTPS in the authorization header. GitHub sign-in passkeys are outside this app’s credential flow.

The vault wraps a random data key with a passphrase-derived scrypt key. The data key encrypts GitHub tokens and actual environment values. Changing the passphrase replaces the key wrap and closes other unlock sessions while preserving encrypted records.

Keep the passphrase somewhere you can recover it. A forgotten passphrase leaves its vault and backups encrypted. A backup requires the passphrase in use when that backup was created. GitHub tokens can be replaced through GitHub if you rebuild access to the repositories.

The vault protects stored values. Clipboard contents, and values on a machine that has already been compromised, fall outside that protection.

## Backup and restore

Open **Recovery** to see the active database path and managed backups, newest first. **Create backup** saves a checked SQLite snapshot in a sibling folder named after the active database file plus `.backups`. Creating a backup keeps the five most recent managed copies and deletes older ones. Each entry shows its path, creation time, last verification, size, and availability. Times are in UTC.

### Try restoring an older backup

1. If the newest file is missing, inaccessible, or damaged, choose an older available copy. **Available** means the file is readable. Select **Verify backup** on that entry to recheck its integrity, foreign keys, and migration history. A failed verification clears only that entry’s verification time.
2. Select **Try restore**. The app copies the chosen backup to a private temporary directory, applies pending migrations there, and checks SQLite integrity and foreign keys. A failed step stops the rehearsal. Open **Record counts** to compare the backup with the migrated copy. Newer edits in your active catalogue are outside this comparison.
3. If the backup contains a vault, optionally enter the passphrase in use when you made that backup and select **Check backup vault**. This repeats the rehearsal on a fresh copy and checks whether the passphrase unlocks its vault key. It opens no session, leaves the current vault alone, and does not decrypt individual secrets.
4. Choose **Return to catalogue** to continue working. The app removes the temporary copy after each check. For a permanent restore, use the [command-line instructions](#command-line-backup-and-restore) with the verified file’s full path and a new destination.

Recovery uses the active catalogue’s backup list. If the catalogue cannot open, use the command line with a known backup file. Copies made on the command line or in an alternate upgrade folder stay outside automatic cleanup.

### Before a catalogue update

When an update needs to change the database schema, the app first takes a SQLite snapshot of any catalogue containing user data. This includes a vault or a saved credential even before the first repository import. A new or empty catalogue and a catalogue already on the current schema skip this step.

The snapshot includes committed writes in the SQLite write-ahead log. The app checks integrity, foreign keys, and migration history before applying any migrations. The catalogue and **Recovery** show the verified copy’s path after the upgrade. Its name ends in `-before-update.sqlite3`.

If you see **Catalogue update paused**, the pending migrations have not run. You can still open **Recovery**. Background requests and page reloads leave the upgrade paused in this server session.

1. Check the displayed backup location, available space, and folder permissions. Select **Retry backup** to try the default location again.
2. To save this snapshot elsewhere, select **Choose backup folder**, enter the full path of an existing private local directory, and select **Retry backup**. For example, use `D:\Private Backups` on Windows or `/home/alex/private-backups` on Linux.
3. If verification keeps failing, keep the original catalogue and use the restore instructions below with a previously verified backup.

The alternate folder applies to this upgrade only. Keep the path shown after the update. Copies outside the default folder are managed manually and stay outside automatic cleanup. Future backups use the default folder. Restarting the server starts a fresh upgrade attempt.

### Command-line backup and restore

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

## Setup and environment values

**Setup & Environment** needs an unlocked vault. While the vault is locked, the page shows the profile names, item names, and variable names with the values hidden. The page offers no view, edit, or delete action for a value, and the local API refuses every setup change with `423`. Unlock the vault to work with commands, runtime versions, and environment variables.

Each tab checks the vault state every few seconds and hides the values at the [last known deadline](#before-the-vault-locks) even if the server stops responding. Commands and example values stay as plain text in the local catalogue, so keep the catalogue file private. Actual environment values stay encrypted in the vault.

## Editing and unsaved changes

Forms compare every field they show with the saved values. When they differ, the form shows **Unsaved changes**, and the app asks before you leave the page or open a link. This includes fields that appear after the form opens. A saved or reset form starts a new baseline.

### When a save response is lost

When you create a note, choose **Save as new note**, or connect a credential, the app gives the submission a unique ID. If the reply is lost, the app checks that ID against the local catalogue. It never needs the note body or GitHub token for this check.

- If the save succeeded, the app confirms it and refreshes the list. A later deletion or disconnection stays in effect.
- If the check cannot reach the server, choose **Check save status** when it’s available again. The form blocks another submission until the check finishes.
- If no save was found, review the list before trying again. An open note keeps its draft. Enter the token again for a credential. A deliberate new submission gets a new ID, even when the fields match.

The tab keeps a pending ID in session storage when available, so reloading the same page can resume the check. Reloading discards unsaved form contents. The catalogue retains the latest 1,024 outcomes across notes and credentials. For an older submission, verify the record in the list before submitting again.

### Editing in two tabs

When you save a note, profile name, command, runtime version, or environment variable, the app checks whether the saved version has changed since you started editing. If another tab saved first, its changes stay intact and your draft stays open.

- **Compare changes** shows the saved version below your draft. Copy any text you want to keep before choosing **Load latest**, which replaces the draft. You can then edit and save the current version.
- **Save as new note** keeps your draft as a separate note. This also works if another tab deleted the original.
- If a setup profile or entry was deleted, copy your draft before reloading. The app cannot save changes to a deleted entry.
- Actual environment values never appear in comparisons. If a replacement conflicts, choose **Set actual value** and enter it again. The vault must remain unlocked to edit setup data.

If a record changed before you could delete it, review the latest version and select delete again. Changes within a profile also invalidate an older request to delete that profile. Local edits invalidate an earlier confirmation to remove the repository from the catalogue.

## Keyboard shortcuts

- Press `/` on the catalogue to move to the **Search** field and select its text. The shortcut does nothing while you type in another field.
- Press `Esc` to close an open editor, such as a note, a setup item, or an environment variable. `Esc` also closes a confirmation dialog and the **Saved views** panel.

## Dates and sync

- **Created on GitHub** and **Modified on GitHub** use GitHub’s repository creation and update timestamps. The catalogue’s Modified sort uses the update timestamp.
- **Last pushed on GitHub** is GitHub’s latest repository push timestamp. **Latest default-branch commit date** is the committer timestamp on the latest verified commit for the default branch.
- **Last local edit** tracks updates to notes, setup, and stack overrides. **Last sync attempt** and **Last complete sync** record the corresponding local refresh events. The app stores timestamps in UTC and displays local time.
- **Last sync attempt** shows a short relative label, such as **2 hours ago**, in the catalogue and in Overview. The tooltip of the time element gives the exact local time.

Sync a repository from Overview or use **Sync all linked repositories** in the catalogue. A preferred or most recently successful credential is tried first. When GitHub reports the same metadata as the last complete sync, the app skips the commit and stack requests and reports **No changes since the last sync.** Bulk runs with at least five pending repositories use the GitHub repository listing to get that metadata, so unchanged repositories need no per-repository request. GitHub access indicators describe the most recent observed result. GitHub may return an unavailable response when a credential loses private access.

### Preview the sync selection

The catalogue’s **Account** filter changes which rows you see. **GitHub accounts to sync** in the **Bulk sync** panel controls which logins can sync. The default is **All accounts**. When the applied filter and the selection differ, choose **Use filtered account** to sync just that login. This leaves your catalogue filters in place.

Check the preview above the sync buttons. It lists selected logins and counts their personal and organization credentials, including credentials that have yet to import a repository. The linked repository count covers all catalogue pages, counts each shared repository once, and excludes local-only entries. Discovery can increase the total. Retry actions process only the eligible subset of the selection.

Discovery, fallback requests, retries, and resumed work use only the selected accounts. If connections or repository links change before submission, the app asks you to review the updated selection before it starts a run. Reconnect a missing account before resuming a paused run, or cancel the run and choose a new selection. A repository linked to multiple accounts also has an account selector on its Overview.

### Run a bulk sync

Use **Discover and sync all connections** in the catalogue to check every connected credential, add repositories they can discover, and refresh linked repositories. This faster mode skips unchanged repositories. Use **Discover and thoroughly sync all connections** to fetch fresh metadata, commits, and stack scans for every repository, even when it has not changed. Unlock the vault before running either mode.

If GitHub cannot find a repository or fork through any linked credential, the bulk summary lists it by name, even if its detailed result is on another page. Follow the name to review access. [GitHub can also return a 404 for a private repository](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#404-not-found-for-an-existing-resource) when a token loses access, so the app keeps your local work until you confirm removal.

If you know the repository or fork was deleted, select **Remove from catalogue** in the summary or the repository’s Overview, then **Confirm local removal**. This permanently deletes its local notes, tags, setup profiles and saved environment values. It also removes the entry from bulk totals and retries. Nothing changes on GitHub. If you need the local data, [make a backup](#backup-and-restore) first.

The **Bulk sync** panel shows saved progress across tabs. An active run also shows how many items remain and an estimated time, measured from the pace of the current run. If the server stops or the vault session expires, unlock the vault and choose **Resume bulk sync** to continue the pending work. **Cancel bulk sync** lets the current item finish and cancels the rest. Finish or cancel the current run before starting another.

After three consecutive failed status checks, **Sync progress is stale** appears. The panel keeps the last known progress, hides the estimate and checks again automatically. The sync may still be running. Wait for the warning to clear before deciding whether work needs to resume.

### Read bulk results and retry

The latest run shows the requested accounts and its start time in your browser’s time zone. Resuming keeps the original start time. Runs saved before this update have no recorded start time.

- **This run** shows only finished repository attempts in the latest run. If you retry two of ten repositories, the list starts empty and grows to two.
- **Latest per repository** shows the most recent bulk result and attempt time for each repository across accounts. In that example, all ten results remain available. A sync from Overview updates the catalogue separately.

Counts cover every page of the selected view. **Refreshed** and **Unchanged** both count as complete. Unchanged means the app reused verified data after checking GitHub metadata.

**Retry eligible now** counts incomplete bulk results across all pages and runs for the currently selected accounts. A shared repository counts once if any selected credential can try now. If every selected credential for a repository is rate-limited, the panel shows the next retry time in your time zone. The count updates automatically. Choose the button to retry when ready.

| Outcome  | Meaning                                                                                                                                       |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Complete | GitHub metadata, the default-branch commit, and applicable stack evidence were checked. A confirmed empty repository also counts as complete. |
| Partial  | Some remote data was verified. Older commit or detector evidence can appear with a stale label.                                               |
| Failed   | GitHub access or the refresh could not be verified. Local data stays available.                                                               |
| Deferred | The credential is rate-limited. Retry once access is available.                                                                               |

In the catalogue, a row that needs attention also shows the short cause of its last attempt, such as **The stack scan did not finish.**, before the recovery link.

Stack detection scans the commit SHA shown in Stack. It checks the root plus up to three child projects in each of `apps` and `packages`, in that directory order and with names sorted inside each directory. It considers at most 18 evidence files and 256 KiB of evidence per scan, with a 48 KiB per-file limit and at most 22 evidence requests before transport retries. Framework signals rank ahead of general language signals. For ties, the fixed order is Next.js, Laravel, React, Solidity, Rust, Go, Python, TypeScript, JavaScript, and PHP. GitHub’s current language inventory can provide lower-confidence signals when manifests and markers yield no tags. Manual overrides take precedence and survive sync.

The detector records its rule version with every scan. A saved scan is reused only when the commit and the version match, so a rule change cannot hide behind an old result. Bump `detectorVersion` in `src/server/github/detector.ts` in the same change as a rule. The comment there lists what counts as a rule. `tests/detector-version.test.ts` records the version and a fingerprint of the rules, and fails until both are updated.

## Catalogue organization

Select a repository's star to pin it ahead of unstarred results. Use **Favorites** for a favorites-only view. In a repository's Overview, add or remove **Personal tags**, then use the catalogue's **Personal tag** filter or search to find matching repositories. Favorites and personal tags work offline and stay attached through GitHub renames and sync.

Search matches repository names, descriptions, stack tags, personal tags, and the titles and bodies of local notes. A note word finds its repository even when the name and tags do not contain it.

Open a repository and choose **Back to catalogue** above its name to return to the same search, filters, sort order and page. The repository URL keeps these settings as you switch sections or reload. A direct repository link without catalogue settings returns to all repositories.

Use **Compact rows** for a long catalogue. It cuts the cell padding and hides the secondary stack-tag, sync-cause, and last-attempt lines, so more repositories fit on one screen. The setting stays in the URL, so a saved view keeps it.

Apply the filters you want, open **Saved views**, and choose **Save current view** after entering a name. The saved link opens the same filters, sort, and grouping at the first page. Catalogue and bulk results each show up to 50 entries per page. **Retry visible incomplete syncs** uses the current catalogue page. Use [**Retry eligible now**](#read-bulk-results-and-retry) for incomplete bulk results across pages.

### Preview a catalogue export

Apply your filters, then choose **Export catalogue**. The preview counts matches across all pages and shows how many public, private and internal repositories the file will contain. By default, the export includes every match and its personal tags.

![Export preview showing three matching repositories, two private, with personal tags excluded](docs/screenshots/catalogue-export.png)

- **Public repositories only** removes private and internal repositories from the matches. If no rows remain, both download buttons are disabled.
- **Exclude personal tags** removes the entire CSV column or JSON field. You can still use a personal tag to filter the catalogue.

Review the counts, then choose **Download CSV** or **Download JSON**. If the matching repositories, names, visibility or personal tags changed since the preview, the app refreshes the selection. Review it again before downloading.

Both formats include repository names, owners, visibility, stacks, favorites, GitHub access, sync status, dates and note counts. The files omit note titles and bodies, tokens and setup values. Review the file before sharing it, even when both options are selected.

For direct downloads, use `GET /api/export?format=csv` or `GET /api/export?format=json` with the catalogue filters. For example, `/api/export?format=json&publicOnly=true&excludePersonalTags=true` applies both restrictions. Direct requests skip the dialog and both options default to `false`.

## Health check

`GET /api/health` returns the local state as JSON:

```json
{
  "status": "ok",
  "version": "0.1.0",
  "uptimeSeconds": 12,
  "database": { "status": "ok" },
  "vault": { "initialized": true, "unlocked": false }
}
```

The response is `200` while `status` is `ok`, and `503` when the catalogue could not be opened or failed the startup check. `database.detail` then names the reason. While the database is unavailable, including during a paused upgrade, `vault.initialized` is `null` because the vault cannot be checked. The body holds no file path, token, or setup value, and the response is not cached. Like the other routes, it answers only on the app's loopback address. `e2e/health.spec.ts` covers the fresh, unlocked, and locked states.

### Private diagnostic summary

1. In **Recovery**, choose **Preview diagnostic summary**. The app builds the preview locally, even with the vault locked.
2. Review the text and decide whether you want to share the counts. **Refresh preview** requests a new snapshot.
3. Choose **Copy diagnostic summary** to copy exactly the displayed text. If clipboard access fails, the app selects the text for manual copying. You decide where to paste it. No report is sent.

The summary includes the app version, platform, migration status, age of the newest available verified backup, error codes, and totals for repositories, accounts, credentials and notes. Backup age is measured from creation. Codes come from startup checks and known failures in the latest repository and bulk sync results from the past seven days.

The local endpoint `GET /api/health?view=diagnostics` returns the preview as a single `summary` string. If the catalogue cannot open, the summary gives a short code and marks unavailable fields. Previewing a paused upgrade leaves it paused.

The summary excludes paths, names, raw error messages, request bodies, tokens, cookies, note contents and environment values. Other parts of Recovery show local paths. Share only the text you reviewed and follow the [security policy](SECURITY.md) for private reports.

## Verification

The [Release checks workflow](.github/workflows/release-checks.yml) runs a clean install and the same app checks on Windows and Ubuntu. Each job identifies its operating system and reports failures at the step that found them. The jobs also run `npm audit --audit-level=high`, so a high or critical advisory in the dependency tree fails the build. Run the same command after a dependency change. Chromium runs the whole browser suite. Firefox and WebKit run only `e2e/smoke.spec.ts`, a narrow check of the catalogue, a repository page, the vault page, and the health endpoint. Each job installs all three browsers. To run the checks locally, install them with `npx playwright install chromium firefox webkit`. On Linux, add `--with-deps` to install browser system dependencies too. [Playwright CI setup](https://playwright.dev/docs/ci)

```text
npm ci
npm run typecheck
npm run lint
npm run test:unit
npm run build
npm run smoke
npx --no-install playwright install chromium
npx --no-install playwright test
```

Browser tests use temporary SQLite catalogues and a GitHub fixture transport with synthetic credentials. They exercise interrupted bulk sync, competing tabs, vault expiry during a save, keyboard focus, and announcement markup on narrow screens.

### Optional live GitHub check

Select an authorized test repository with a commit on its default branch and a recognizable stack manifest, such as a root `package.json` declaring Next.js. Create a fine-grained token scoped to that test repository with the read-only permissions described above. Build the production app first, then supply these environment variables to `npm run test:live`:

- `REPO_MANAGER_LIVE_REPOSITORY` with the test repository's `OWNER/REPO`.
- `REPO_MANAGER_LIVE_TOKEN` from your local secret manager or CI secret store.
- `REPO_MANAGER_LIVE_OWNER_KIND` set to `organization` for an organization-owned repository. The default is `personal`.

The check imports that repository into a temporary catalogue and verifies the default-branch commit and stack evidence saved for it. It reports the platform and stage without printing tokens, repository identifiers, or contents. The normal release workflow uses fixtures.

The [Live GitHub check workflow](.github/workflows/live-github.yml) runs the same command every Monday at 05:30 UTC, and on demand. Add `REPO_MANAGER_LIVE_TOKEN` as a repository secret, and `REPO_MANAGER_LIVE_REPOSITORY` and `REPO_MANAGER_LIVE_OWNER_KIND` as repository variables. Keep the token scoped to the test repository and set an expiration you can renew. Without the secret, the job reports the missing token and passes, so a fork or a fresh clone is not red.
