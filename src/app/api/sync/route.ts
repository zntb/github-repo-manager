import { after } from "next/server";
import { database } from "@/server/db";
import { bulkState, cancelBulk, processBulk, resumeBulk, startBulk } from "@/server/github/bulk";
import { syncRepository } from "@/server/github/sync";
import { json, localRoute, readObject, RequestError } from "@/server/http";
import { requireVault } from "@/server/vault";
import { cookieName, vaultSessions } from "@/server/vault/sessions";
import { readPage } from "@/lib/pagination";

export const GET = localRoute(request => {
  const params = request.nextUrl.searchParams;
  return json(bulkState(database(), readPage(params.get("report")), params.get("results") === "latest"));
});

export const POST = localRoute(async (request) => {
  const { repositoryId, action, ids, runId, visible, accountIds, preview } = await readObject(request);
  if (preview !== undefined && (!Array.isArray(preview) || !preview.length || preview.length > 10_000 ||
    preview.some(version => typeof version !== "string" || !/^[a-f0-9]{64}$/.test(version)))) {
    throw new RequestError(400, "Review the sync selection and try again.");
  }
  if (accountIds !== undefined && (!Array.isArray(accountIds) || !accountIds.length || accountIds.length > 10_000 ||
    accountIds.some(id => typeof id !== "string" || !id || id.length > 128) || new Set(accountIds).size !== accountIds.length)) {
    throw new RequestError(400, "Select one or more GitHub accounts.");
  }
  const report = readPage(request.nextUrl.searchParams.get("report"));
  if (action === "cancel" || action === "resume") {
    if (accountIds !== undefined || preview !== undefined) throw new RequestError(400, "An existing run keeps its original accounts.");
    if (typeof runId !== "string" || !runId || runId.length > 128) throw new RequestError(400, "Select a bulk sync run.");
  }
  if (action === "cancel") {
    cancelBulk(database(), runId as string);
    return json(bulkState(database(), report));
  }
  if (action === "bulk" || action === "connections" || action === "connections-full" || action === "resume" || action === "retry") {
    if ((action === "connections" || action === "connections-full" || action === "retry") && ids !== undefined) {
      throw new RequestError(400, "This bulk action chooses its repositories from the catalogue.");
    }
    if (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 10_000 ||
      ids.some(id => typeof id !== "string" || !id || id.length > 128))) {
      throw new RequestError(400, "Select a valid set of repositories to retry.");
    }
    const token = request.cookies.get(cookieName)?.value;
    const session = requireVault(request);
    const db = database();
    const id = action === "resume" ? runId as string : action === "retry" ? startBulk(db, "selected", "incomplete", accountIds, preview) :
      startBulk(db, action === "connections-full" ? "connections-full" :
        action === "connections" ? "connections" : ids ? visible === true ? "visible" : "selected" : "linked", ids, accountIds, preview);
    if (action === "resume") resumeBulk(db, id);
    after(() => processBulk(db, id, () => {
      if (vaultSessions.get(token) !== session) throw new RequestError(423, "Unlock the vault and resume bulk sync.");
      return session.key;
    }));
    return json(bulkState(db, report), 202);
  }
  if (typeof repositoryId !== "string" || !repositoryId) throw new RequestError(400, "Select a repository to sync.");
  requireVault(request);
  return json(await syncRepository(database(), repositoryId, () => requireVault(request).key, undefined, { accountIds }));
});
