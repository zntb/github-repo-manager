import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { database, databasePath, retryUpdate } from "@/server/db";
import { createCatalogueBackup, verifyCatalogueBackup } from "@/server/db/backup";
import { tryRestore } from "@/server/db/try-restore";
import { json, localRoute, readObject, RequestError } from "@/server/http";

export const POST = localRoute(async (request) => {
  const { action, folder, backupId, passphrase } = await readObject(request);
  if (action === "retryUpdate") {
    if (folder !== undefined) {
      if (typeof folder !== "string" || !isAbsolute(folder) || folder.includes("\0") ||
        (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(folder))) {
        throw new RequestError(400, "Enter the full path of a local backup folder.");
      }
      try {
        if (!statSync(folder).isDirectory()) throw new Error();
      } catch {
        throw new RequestError(400, "Choose an existing folder you can access.");
      }
    }
    if (!retryUpdate(folder === undefined ? undefined : resolve(folder))) {
      throw new RequestError(409, "There is no paused update. Reload the page to see the current catalogue.");
    }
    return json({ updated: true });
  }
  if (action === "create") return json(await createCatalogueBackup(database(), databasePath()), 201);
  if (action === "verify") return json(verifyCatalogueBackup(database(), databasePath(), backupId));
  if (action === "tryRestore") return json(await tryRestore(database(), databasePath(), backupId));
  if (action === "checkVault") {
    if (typeof passphrase !== "string" || !passphrase || Buffer.byteLength(passphrase) > 1024) {
      throw new RequestError(400, "Enter a valid backup passphrase.");
    }
    return json(await tryRestore(database(), databasePath(), backupId, passphrase));
  }
  throw new RequestError(400, "Choose a backup action.");
});
