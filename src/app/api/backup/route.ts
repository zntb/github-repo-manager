import { database, databasePath } from "@/server/db";
import { createCatalogueBackup, verifyCatalogueBackup } from "@/server/db/backup";
import { json, localRoute, readObject, RequestError } from "@/server/http";

export const POST = localRoute(async (request) => {
  const { action } = await readObject(request);
  if (action === "create") return json(await createCatalogueBackup(database(), databasePath()), 201);
  if (action === "verify") return json(verifyCatalogueBackup(database(), databasePath()));
  throw new RequestError(400, "Choose a backup action.");
});
