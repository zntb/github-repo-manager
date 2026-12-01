# GitHub Repository Manager

## Vault recovery

The vault wraps a random data key with a passphrase-derived scrypt key. The data key encrypts GitHub tokens and actual environment values. Changing the passphrase replaces the key wrap and closes other unlock sessions while preserving encrypted records.

Keep the passphrase somewhere you can recover it. A forgotten passphrase leaves its vault and backups encrypted. A backup requires the passphrase in use when that backup was created. GitHub tokens can be replaced through GitHub if you rebuild access to the repositories.

The vault protects stored values. Clipboard contents, and values on a machine that has already been compromised, fall outside that protection.
