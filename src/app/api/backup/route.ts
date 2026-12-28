import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { database, databasePath, retryUpdate } from "@/server/db";
import { createCatalogueBackup, verifyCatalogueBackup } from "@/server/db/backup";
import { json, localRoute, readObject, RequestError } from "@/server/http";

export const POST = localRoute(async (request) => {
  const { action, folder } = await readObject(request);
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
  if (action === "verify") return json(verifyCatalogueBackup(database(), databasePath()));
  throw new RequestError(400, "Choose a backup action.");
});
