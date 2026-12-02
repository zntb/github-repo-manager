import { database } from "@/server/db";
import { bulkSync } from "@/server/github/bulk";
import { syncRepository } from "@/server/github/sync";
import { json, localRoute, readObject, RequestError } from "@/server/http";
import { requireVault } from "@/server/vault";

export const POST = localRoute(async (request) => {
  const { repositoryId, action, ids } = await readObject(request);
  if (action === "bulk" || action === "connections") {
    if (action === "connections" && ids !== undefined) throw new RequestError(400, "Connection sync checks all connected accounts.");
    if (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 10_000 ||
      ids.some(id => typeof id !== "string" || !id || id.length > 128))) {
      throw new RequestError(400, "Select a valid set of repositories to retry.");
    }
    const session = requireVault(request);
    const result = await bulkSync(database(), () => {
      if (requireVault(request) !== session) throw new RequestError(423, "Unlock the vault and try again.");
      return session.key;
    }, ids, action === "connections");
    return json(result.discovery ? { ...result.discovery, outcomes: result.outcomes } : result.summary);
  }
  if (typeof repositoryId !== "string" || !repositoryId) throw new RequestError(400, "Select a repository to sync.");
  requireVault(request);
  return json(await syncRepository(database(), repositoryId, () => requireVault(request).key));
});
