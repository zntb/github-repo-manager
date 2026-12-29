# Security Policy

## Supported versions

Security fixes are applied to the current `main` branch. Older commits do not receive separate fixes. If you can safely check the latest revision, include whether the issue still occurs there.

## Reporting a vulnerability

Email `zntbdev@proton.me` to report a suspected vulnerability. Use a private report for issues involving vault access, credential exposure, local request protections, or unauthorized access to catalogue data. Keep vulnerability details out of public issues and pull requests while the report is being reviewed.

Include the affected version or commit, operating system, the conditions under which the issue occurs, and its impact. Use synthetic data for any supporting material. Leave out real GitHub tokens, vault passphrases, session cookies, environment values, private repository identifiers, and SQLite catalogues or backups.

If you include a [diagnostic summary](README.md#private-diagnostic-summary), review the preview first. Omit counts you consider sensitive. Avoid screenshots of Recovery because the surrounding page includes local file paths. Copying the summary does not submit a report.

Use synthetic repositories for [catalogue exports](README.md#preview-a-catalogue-export) attached to reports. Even a public-only file with personal tags excluded reveals favorites, access status and note counts.

The maintainer will review the report, follow up if more information is needed, and coordinate disclosure with you when a fix or mitigation is available. If a GitHub token may have been exposed, revoke it through GitHub.
