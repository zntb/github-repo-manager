import { database } from "@/server/db";
import { syncRepository } from "@/server/github/sync";
import { json, localRoute, readObject, RequestError } from "@/server/http";
import { requireVault } from "@/server/vault";

export const POST = localRoute(async (request) => {
  const { repositoryId } = await readObject(request);
  if (typeof repositoryId !== "string" || !repositoryId) throw new RequestError(400, "Select a repository to sync.");
  requireVault(request);
  return json(await syncRepository(database(), repositoryId, () => requireVault(request).key));
});
