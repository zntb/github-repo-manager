# GitHub Repository Manager

A single-user catalogue for repositories from several GitHub accounts and organizations. The application runs on your desktop through a local Next.js and SQLite server. Browse and edit local data with GitHub unavailable. Unlock the vault for GitHub requests and actual environment values.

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

The app validates the loopback Host and requires the same origin for state-changing endpoints. The vault session cookie is HTTP-only, host-only, and SameSite=Strict. It uses local HTTP, so the cookie omits the Secure flag. An unlock session expires after 10 minutes idle or 30 minutes from issuance. Explicit lock and server restart close unlock sessions.

## Connect and import

1. Initialize the vault or unlock it.
2. In GitHub, create a **fine-grained personal access token**. Select the personal account or organization as the resource owner and choose the repositories you want to manage. Grant **Metadata read** and **Contents read**. An organization can require approval before the token can access private repositories. [GitHub token setup](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
3. In **Connections**, enter a label, owner type, resource owner, and token. Add separate credentials for additional resource owners or repository selections under the same login.
4. In **Import**, select the credential, discover repositories or look up a GitHub repository URL, and import the checked rows. Observed access depends on the token, selected repositories, and organization policy.

The app uses GitHub REST API GET requests. Replace an expired or rejected token in Connections. Replacement requires the original GitHub account and resets observed access. Disconnect removes the local encrypted token and access links. Repositories with no remaining links stay in the catalogue as local-only.

## Database location

| Platform | Default catalogue |
| --- | --- |
| Windows | `%LOCALAPPDATA%\github-repo-manager\catalogue.sqlite3` |
| Linux | `$XDG_DATA_HOME/github-repo-manager/catalogue.sqlite3` when XDG_DATA_HOME is absolute. Otherwise `~/.local/share/github-repo-manager/catalogue.sqlite3`. |

Set `REPO_MANAGER_DB_PATH` before starting the app or using the database commands to select a local file.

```powershell
$env:REPO_MANAGER_DB_PATH = 'D:\Data\repo-manager\catalogue.sqlite3'
npm start
```

```sh
REPO_MANAGER_DB_PATH="$HOME/data/repo-manager/catalogue.sqlite3" npm start
```

Startup applies the checked-in migrations and uses foreign keys, WAL, and a busy timeout. Keep catalogue files, sidecars, and backups in a private local directory.

## Vault recovery

The browser sends typed tokens and passphrases to the local server over loopback. The app clears submitted secret fields, requests that the browser skip autofill, and keeps plaintext out of browser storage. The browser holds an opaque session cookie. Browser password managers and extensions may ignore autofill settings or record what you type, so disable those features for the loopback origin if you need that protection.

The vault passphrase stays on-device. The local server stores GitHub tokens as encrypted SQLite records and sends them only to `https://api.github.com` over HTTPS in the authorization header. GitHub sign-in passkeys are outside this app’s credential flow.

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

## Dates and sync

- **Created on GitHub** and **Modified on GitHub** use GitHub’s repository creation and update timestamps. The catalogue’s Modified sort uses the update timestamp.
- **Last pushed on GitHub** is GitHub’s latest repository push timestamp. **Latest default-branch commit date** is the committer timestamp on the latest verified commit for the default branch.
- **Last local edit** tracks updates to notes, setup, and stack overrides. **Last sync attempt** and **Last complete sync** record the corresponding local refresh events. The app stores timestamps in UTC and displays local time.

Sync a repository from Overview or use **Sync all linked repositories** in the catalogue. A preferred or most recently successful credential is tried first. GitHub access indicators describe the most recent observed result. GitHub may return an unavailable response when a credential loses private access.

| Outcome | Meaning |
| --- | --- |
| Complete | GitHub metadata, the default-branch commit, and applicable stack evidence were checked. A confirmed empty repository also counts as complete. |
| Partial | Some remote data was verified. Older commit or detector evidence can appear with a stale label. |
| Failed | GitHub access or the refresh could not be verified. Local data stays available. |
| Deferred | The credential is rate-limited or the vault locked during bulk work. Retry once access is available. |

Stack detection scans the commit SHA shown in Stack. It checks the root plus up to three child projects under `apps` and `packages`, in that directory order and with names sorted inside each directory. It considers at most 18 evidence files and 256 KiB of evidence per scan, with a 48 KiB per-file limit and at most 22 evidence requests before transport retries. Framework signals rank ahead of general language signals. For ties, the fixed order is Next.js, Laravel, React, Solidity, Rust, Go, Python, TypeScript, JavaScript, and PHP. GitHub’s current language inventory can provide lower-confidence signals when manifests and markers yield no tags. Manual overrides take precedence and survive sync.

## Verification

Install Chromium for browser tests. On Linux, Playwright can also install browser system dependencies. [Playwright browser setup](https://playwright.dev/docs/browsers#install-system-dependencies)

```text
npx playwright install chromium
npm run typecheck
npm run lint
npm run test:unit
npm run test:e2e
npm run build
npm run smoke
```

Tests use temporary SQLite catalogues and a GitHub fixture transport with synthetic credentials. See [the build plan](build-plan.md) for completed checks and remaining platform or live GitHub verification.
