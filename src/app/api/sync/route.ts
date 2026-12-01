import { database } from "@/server/db";
import { bulkSync } from "@/server/github/bulk";
import { syncRepository } from "@/server/github/sync";
import { json, localRoute, readObject, RequestError } from "@/server/http";
import { requireVault } from "@/server/vault";

export const POST = localRoute(async (request) => {
  const { repositoryId, action, ids } = await readObject(request);
  if (action === "bulk") {
    if (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 10_000 ||
      ids.some(id => typeof id !== "string" || !id || id.length > 128))) {
      throw new RequestError(400, "Select a valid set of repositories to retry.");
    }
    requireVault(request);
    return json(await bulkSync(database(), () => requireVault(request).key, ids));
  }
  if (typeof repositoryId !== "string" || !repositoryId) throw new RequestError(400, "Select a repository to sync.");
  requireVault(request);
  return json(await syncRepository(database(), repositoryId, () => requireVault(request).key));
});
