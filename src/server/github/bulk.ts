import "server-only";
import { randomUUID } from "node:crypto";
import { and, count, eq, exists, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { RemoteRepository } from "../../lib/repository";
import { retrySelection, type BulkItemResult, type BulkMode, type BulkPauseReason, type BulkRun,
  type BulkState, type SyncOutcome } from "../../lib/sync";
import { pageWindow } from "../../lib/pagination";
import { syncSelection } from "../../lib/sync-selection";
import type { AppDatabase, AppTransaction } from "../db";
import { accounts, bulkItems, bulkResults, bulkRuns, credentials, repositories, repositoryCredentials } from "../db/schema";
import { RequestError } from "../http";
import { unavailableRepositories } from "../repository-local";
import { readSecretBytes } from "../vault";
import { GitHubFailure, github } from "./client";
import { discoverConnection } from "./imports";
import { saveCooldown } from "./credentials";
import { syncRepository } from "./sync";
import { syncAccounts } from "./sync-selection";

type Run = typeof bulkRuns.$inferSelect;
type Item = typeof bulkItems.$inferSelect;
const state = globalThis as typeof globalThis & { repositoryManagerBulkWorkers?: Set<string> };
const workers = state.repositoryManagerBulkWorkers ??= new Set();

function runnerAlive(run: Run) {
  if (run.runnerPid === process.pid) return workers.has(run.id);
  if (!run.runnerPid || run.runnerPid < 1) return false;
  try {
    process.kill(run.runnerPid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function interruptedRun(run: Run): Run {
  if (run.status !== "running" || runnerAlive(run)) return run;
  return {
    ...run,
    status: run.cancelRequested ? "cancelled" : "paused",
    pauseReason: run.cancelRequested ? null : "interrupted",
    runnerPid: null,
  };
}

function recoverRun(tx: AppTransaction) {
  const row = tx.select().from(bulkRuns).get();
  if (!row) return row;
  const run = interruptedRun(row);
  if (run === row) return row;
  return tx.update(bulkRuns).set({
    status: run.status as Run["status"], pauseReason: run.pauseReason, runnerPid: run.runnerPid,
  }).where(eq(bulkRuns.id, row.id)).returning().get();
}

function retryOptions(tx: AppTransaction) {
  const now = Date.now();
  return tx.select({
    repositoryId: bulkResults.repositoryId, accountId: credentials.accountId,
    waitUntil: sql<number | null>`nullif(min(case when ${credentials.rateLimitedUntil} > ${now}
      then ${credentials.rateLimitedUntil} else 0 end), 0)`,
  }).from(bulkResults)
    .innerJoin(repositoryCredentials, eq(repositoryCredentials.repositoryId, bulkResults.repositoryId))
    .innerJoin(credentials, eq(credentials.id, repositoryCredentials.credentialId))
    .where(ne(bulkResults.status, "complete"))
    .groupBy(bulkResults.repositoryId, credentials.accountId).all();
}

export function bulkState(db: AppDatabase, reportPage = 1, latest = false): BulkState {
  return db.transaction((tx) => {
    const row = tx.select().from(bulkRuns).get();
    const run = row ? interruptedRun(row) : row;
    const linked = exists(tx.select({ id: repositoryCredentials.repositoryId }).from(repositoryCredentials)
      .where(eq(repositoryCredentials.repositoryId, bulkResults.repositoryId)));
    // saveResult writes both records atomically. A queued item can still have an older bulk result.
    const reportFilter = run && !latest ? exists(tx.select({ id: bulkItems.targetId }).from(bulkItems)
      .where(and(eq(bulkItems.runId, run.id), eq(bulkItems.kind, "repository"),
        eq(bulkItems.targetId, bulkResults.repositoryId), isNotNull(bulkItems.result)))) : undefined;
    const counts = { refreshed: 0, unchanged: 0, partial: 0, failed: 0, deferred: 0 };
    const groups = tx.select({ status: bulkResults.status, unchanged: bulkResults.unchanged, total: count() })
      .from(bulkResults).where(reportFilter).groupBy(bulkResults.status, bulkResults.unchanged).all();
    for (const group of groups) {
      const key = group.status === "complete" ? group.unchanged ? "unchanged" : "refreshed" : group.status;
      counts[key] += group.total;
    }
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const { page, pages, size, offset } = pageWindow(reportPage, total);
    const retries = retryOptions(tx);
    const summary = tx.select({
      repositoryId: bulkResults.repositoryId, status: bulkResults.status, message: bulkResults.message,
      failureCode: bulkResults.failureCode, retryAt: bulkResults.retryAt,
      attemptedAt: bulkResults.attemptedAt, fullName: repositories.fullName,
      linked: linked.mapWith(Boolean),
    }).from(bulkResults).innerJoin(repositories, eq(repositories.id, bulkResults.repositoryId))
      .where(reportFilter)
      .orderBy(bulkResults.position, repositories.fullName, repositories.id).limit(size).offset(offset).all();
    const report = { page, pages, latest: latest || !run, counts };
    if (!run) return { run: null, summary, report, retries };
    const items = tx.select().from(bulkItems).where(eq(bulkItems.runId, run.id)).orderBy(bulkItems.position).all();
    const repos = items.filter(item => item.kind === "repository");
    const reviews = new Map<string, string>();
    if (run.status === "completed") {
      for (const item of repos) {
        if (item.result?.kind === "repository" && item.result.outcome.failureCode === "access-review") {
          reviews.set(item.targetId, item.result.outcome.attemptedAt);
        }
      }
    }
    const connections = items.filter(item => item.kind === "connection");
    const discovery: BulkRun["discovery"] = { total: connections.length, processed: 0, added: 0, errors: [] };
    for (const item of connections) {
      if (item.result?.kind !== "connection") continue;
      discovery.processed++;
      discovery.added += item.result.added;
      if (item.result.error) discovery.errors.push({
        id: item.targetId, connection: item.label, message: item.result.error,
        failureCode: item.result.failureCode, retryAt: item.result.retryAt,
      });
    }
    const activeItems = run.phase === "discovery" ? connections : repos;
    return {
      summary,
      report,
      retries,
      run: {
        startedAt: run.startedAt, logins: run.logins,
        id: run.id, accountIds: run.accountIds, mode: run.mode, status: run.status, phase: run.phase,
        cancelRequested: run.cancelRequested, pauseReason: run.pauseReason,
        total: repos.length, processed: repos.filter(item => item.result).length,
        unavailable: reviews.size ? unavailableRepositories(tx).filter(repo => reviews.get(repo.repositoryId) === repo.attemptedAt) : [],
        completed: repos.filter(item => item.result?.kind === "repository" && item.result.outcome.status === "complete").length,
        current: run.status === "running" ? activeItems.find(item => !item.result)?.label ?? null : null,
        discovery,
      },
    };
  });
}

function enqueue(tx: AppTransaction, runId: string, kind: Item["kind"], targets: Array<{ id: string; label: string }>) {
  for (let start = 0; start < targets.length; start += 500) {
    tx.insert(bulkItems).values(targets.slice(start, start + 500).map(({ id, label }, offset) => ({
      runId, kind, targetId: id, label, position: start + offset,
    }))).run();
  }
}

function selectRepositories(tx: AppTransaction, requested?: string[] | "incomplete", accountIds?: string[]) {
  const eligible = requested === "incomplete" ? retrySelection(retryOptions(tx), accountIds).ready : null;
  const ids = requested === "incomplete" ? tx.select({ id: bulkResults.repositoryId }).from(bulkResults)
    .where(ne(bulkResults.status, "complete")) : requested;
  return tx.selectDistinct({ id: repositories.id, label: repositories.fullName }).from(repositories)
    .innerJoin(repositoryCredentials, eq(repositoryCredentials.repositoryId, repositories.id))
    .innerJoin(credentials, eq(credentials.id, repositoryCredentials.credentialId))
    .where(and(ids ? inArray(repositories.id, ids) : undefined, accountIds && inArray(credentials.accountId, accountIds)))
    .orderBy(repositories.fullName, repositories.id).all()
    .filter(repo => !eligible || eligible.has(repo.id));
}

function checkAccounts(tx: AppTransaction, accountIds: string[]) {
  if (!accountIds.length || tx.selectDistinct({ id: credentials.accountId }).from(credentials)
    .where(inArray(credentials.accountId, accountIds)).all().length !== accountIds.length) {
    throw new RequestError(409, "A GitHub account is no longer connected. Review the sync selection.", "stale");
  }
}

export function startBulk(db: AppDatabase, mode: BulkMode, requested?: string[] | "incomplete", accountIds?: string[],
  preview?: string[]) {
  const id = randomUUID();
  db.transaction((tx) => {
    const previous = recoverRun(tx);
    if (previous?.status === "running" || previous?.status === "paused") {
      throw new RequestError(409, "A bulk sync already has unfinished work.");
    }
    // Validate the displayed selection before replacing the previous run. Freeze
    // even "All accounts" so later connections cannot expand pending work.
    if (preview) {
      const current = syncSelection(syncAccounts(tx), accountIds);
      if (current.missing || current.accounts.length !== preview.length ||
        current.accounts.some((account, index) => account.version !== preview[index])) {
        throw new RequestError(409, "Accounts, credentials or repository links changed. Review the sync selection and try again.", "stale");
      }
      accountIds = current.accounts.map(account => account.id);
    } else if (accountIds) {
      checkAccounts(tx, accountIds);
    }
    const selected = accountIds && inArray(credentials.accountId, accountIds);
    const logins = tx.selectDistinct({ login: accounts.login }).from(accounts)
      .innerJoin(credentials, eq(credentials.accountId, accounts.id)).where(selected).orderBy(accounts.login).all();
    tx.delete(bulkRuns).run();
    const discovering = mode === "connections" || mode === "connections-full";
    const targets = discovering ? tx.select({ id: credentials.id, label: credentials.label, owner: credentials.resourceOwner })
      .from(credentials).where(selected).orderBy(credentials.resourceOwner, credentials.label, credentials.id).all()
      .map(connection => ({ id: connection.id, label: `${connection.label} (${connection.owner})` }))
      : selectRepositories(tx, requested, accountIds);
    if (!targets.length && requested === "incomplete") throw new RequestError(409, "No incomplete repositories are eligible to retry now.");
    if (!targets.length) throw new RequestError(409, discovering
      ? "Connect a GitHub account before syncing."
      : "No selected repositories have a linked credential.");
    tx.insert(bulkRuns).values({
      startedAt: new Date().toISOString(), logins: logins.map(account => account.login),
      id, mode, accountIds, status: "running", phase: discovering ? "discovery" : "repositories", runnerPid: process.pid,
    }).run();
    enqueue(tx, id, discovering ? "connection" : "repository", targets);
  }, { behavior: "immediate" });
  workers.add(id);
  return id;
}

export function resumeBulk(db: AppDatabase, id: string) {
  db.transaction((tx) => {
    const run = recoverRun(tx);
    if (run?.id !== id || run.status !== "paused") throw new RequestError(409, "This bulk sync cannot be resumed.");
    if (run.accountIds) checkAccounts(tx, run.accountIds);
    tx.update(bulkRuns).set({ status: "running", runnerPid: process.pid, pauseReason: null })
      .where(eq(bulkRuns.id, id)).run();
  }, { behavior: "immediate" });
  workers.add(id);
}

export function cancelBulk(db: AppDatabase, id: string) {
  db.transaction((tx) => {
    const run = recoverRun(tx);
    if (run?.id !== id || (run.status !== "running" && run.status !== "paused")) {
      throw new RequestError(409, "This bulk sync is no longer active.");
    }
    tx.update(bulkRuns).set(run.status === "running" ? { cancelRequested: true } :
      { status: "cancelled", cancelRequested: true, pauseReason: null, runnerPid: null })
      .where(eq(bulkRuns.id, id)).run();
  }, { behavior: "immediate" });
}

function itemKey(item: Item) {
  return and(eq(bulkItems.runId, item.runId), eq(bulkItems.kind, item.kind), eq(bulkItems.targetId, item.targetId));
}

function saveResult(tx: AppTransaction, item: Item, result: BulkItemResult, mode: BulkMode) {
  const saved = tx.update(bulkItems).set({ result }).where(and(itemKey(item), isNull(bulkItems.result))).run();
  if (!saved.changes || result.kind !== "repository") return;
  if (!tx.select({ id: repositories.id }).from(repositories).where(eq(repositories.id, item.targetId)).get()) return;
  const { outcome } = result;
  const previous = mode === "selected" || mode === "visible"
    ? tx.select({ position: bulkResults.position }).from(bulkResults).where(eq(bulkResults.repositoryId, item.targetId)).get()
    : undefined;
  const values = { ...outcome, unchanged: outcome.unchanged ?? false, retryAt: outcome.retryAt ?? null,
    position: previous?.position ?? item.position };
  tx.insert(bulkResults).values(values).onConflictDoUpdate({ target: bulkResults.repositoryId, set: values }).run();
}

function nextItem(db: AppDatabase, id: string) {
  return db.transaction((tx) => {
    const run = tx.select().from(bulkRuns).where(eq(bulkRuns.id, id)).get();
    if (run?.status !== "running" || run.runnerPid !== process.pid) return;
    if (run.cancelRequested) {
      tx.update(bulkRuns).set({ status: "cancelled", runnerPid: null }).where(eq(bulkRuns.id, id)).run();
      return;
    }
    const pending = (kind: Item["kind"]) => tx.select().from(bulkItems)
      .where(and(eq(bulkItems.runId, id), eq(bulkItems.kind, kind), isNull(bulkItems.result)))
      .orderBy(bulkItems.position).limit(1).get();
    if (run.phase === "discovery") {
      const connection = pending("connection");
      if (connection) return { run, item: connection };
      enqueue(tx, id, "repository", selectRepositories(tx, undefined, run.accountIds ?? undefined));
      tx.update(bulkRuns).set({ phase: "repositories" }).where(eq(bulkRuns.id, id)).run();
    }
    const repository = pending("repository");
    if (repository) return { run, item: repository };
    // Keep earlier results for local-only entries until the repository itself is removed.
    tx.update(bulkRuns).set({ status: "completed", runnerPid: null }).where(eq(bulkRuns.id, id)).run();
  }, { behavior: "immediate" });
}

function pauseBulk(db: AppDatabase, id: string, reason: BulkPauseReason) {
  db.transaction((tx) => {
    const run = tx.select().from(bulkRuns).where(eq(bulkRuns.id, id)).get();
    if (run?.status !== "running") return;
    tx.update(bulkRuns).set({
      status: run.cancelRequested ? "cancelled" : "paused",
      pauseReason: run.cancelRequested ? null : reason, runnerPid: null,
    }).where(eq(bulkRuns.id, id)).run();
  }, { behavior: "immediate" });
}

async function prefetchFreshMetadata(db: AppDatabase, runId: string, key: () => Buffer,
  target: Map<string, Map<string, RemoteRepository>>, accountIds: string[] | null) {
  const pending = db.selectDistinct({ id: bulkItems.targetId }).from(bulkItems)
    .where(and(eq(bulkItems.runId, runId), eq(bulkItems.kind, "repository"), isNull(bulkItems.result))).all();
  if (pending.length < 5) return;
  const pendingIds = new Set(pending.map(row => row.id));
  const nodeRows = db.select({ id: repositories.id, nodeId: repositories.nodeId }).from(repositories).all();
  const nodeByRepository = new Map<string, string>();
  const repositoryByNode = new Map<string, string>();
  for (const row of nodeRows) {
    if (!pendingIds.has(row.id)) continue;
    nodeByRepository.set(row.id, row.nodeId);
    repositoryByNode.set(row.nodeId, row.id);
  }
  const links = db.select({ repositoryId: repositoryCredentials.repositoryId, id: credentials.id, revision: credentials.revision,
    ownerKind: credentials.ownerKind, resourceOwner: credentials.resourceOwner,
    secretId: credentials.secretId, rateLimitedUntil: credentials.rateLimitedUntil })
    .from(repositoryCredentials).innerJoin(credentials, eq(credentials.id, repositoryCredentials.credentialId))
    .where(accountIds ? inArray(credentials.accountId, accountIds) : undefined)
    .orderBy(credentials.id).all().filter(link => pendingIds.has(link.repositoryId));
  const targets = new Map<string, { credential: typeof links[number]; nodeIds: Set<string> }>();
  for (const link of links) {
    const nodeId = nodeByRepository.get(link.repositoryId);
    if (!nodeId) continue;
    let group = targets.get(link.id);
    if (!group) {
      group = { credential: link, nodeIds: new Set() };
      targets.set(link.id, group);
    }
    group.nodeIds.add(nodeId);
  }
  for (const { credential, nodeIds } of targets.values()) {
    if (credential.rateLimitedUntil && credential.rateLimitedUntil > Date.now()) continue;
    let token: Buffer | undefined;
    try {
      token = readSecretBytes(db, key(), credential.secretId, `credential:${credential.id}:token`);
      const remaining = new Set(nodeIds);
      let page: number | null = 1;
      while (page !== null && remaining.size) {
        const result = await github.list(token, credential.ownerKind, credential.resourceOwner, page, 100);
        for (const entry of result.repositories) {
          if (!remaining.delete(entry.nodeId)) continue;
          const repositoryId = repositoryByNode.get(entry.nodeId);
          if (!repositoryId) continue;
          let perRepository = target.get(repositoryId);
          if (!perRepository) { perRepository = new Map(); target.set(repositoryId, perRepository); }
          perRepository.set(credential.id, entry);
        }
        page = result.next;
      }
    } catch (error) {
      if (error instanceof RequestError && error.status === 423) throw error;
      if (GitHubFailure.is(error) && error.code === "rate-limit") saveCooldown(db, credential, error);
      if (!GitHubFailure.is(error) && !(error instanceof RequestError)) throw error;
    } finally {
      token?.fill(0);
    }
  }
}

export async function processBulk(db: AppDatabase, id: string, key: () => Buffer) {
  const freshByRepository = new Map<string, Map<string, RemoteRepository>>();
  const rememberFresh = (credentialId: string, saved: Array<{ id: string; metadata: RemoteRepository }>) => {
    for (const { id: repositoryId, metadata } of saved) {
      let perRepository = freshByRepository.get(repositoryId);
      if (!perRepository) { perRepository = new Map(); freshByRepository.set(repositoryId, perRepository); }
      perRepository.set(credentialId, metadata);
    }
  };
  try {
    const initial = db.select().from(bulkRuns).where(eq(bulkRuns.id, id)).get();
    if (initial?.status === "running" && initial.runnerPid === process.pid && initial.phase === "repositories" &&
      initial.mode !== "connections-full") {
      await prefetchFreshMetadata(db, id, key, freshByRepository, initial.accountIds);
    }
    for (let next = nextItem(db, id); next; next = nextItem(db, id)) {
      const { item, run } = next;
      key();
      const checkpoint = (tx: AppTransaction, result: BulkItemResult) => saveResult(tx, item, result, run.mode);
      try {
        if (item.kind === "connection") {
          await discoverConnection(db, key, item.targetId, (tx, added) => checkpoint(tx, { kind: "connection", added }),
            rememberFresh);
        } else {
          if (!db.select({ id: repositoryCredentials.credentialId }).from(repositoryCredentials)
            .where(eq(repositoryCredentials.repositoryId, item.targetId)).limit(1).get()) {
            throw new RequestError(409, "The repository has no linked credentials.");
          }
          const outcome = await syncRepository(db, item.targetId, key, undefined, {
            checkpoint: (tx, result) => checkpoint(tx, { kind: "repository", outcome: result }),
            fresh: freshByRepository.get(item.targetId),
            thorough: run.mode === "connections-full",
            accountIds: run.accountIds ?? undefined,
          });
          // A coalesced sync may already have committed before it was joined.
          if (!db.select({ result: bulkItems.result }).from(bulkItems).where(itemKey(item)).get()?.result) {
            db.transaction((tx) => checkpoint(tx, { kind: "repository", outcome }));
          }
        }
      } catch (error) {
        if (error instanceof RequestError && error.status === 423) throw error;
        if (!(error instanceof RequestError) && !GitHubFailure.is(error)) throw error;
        db.transaction((tx) => {
          if (item.kind === "connection") checkpoint(tx, {
            kind: "connection", added: 0, error: error.message,
            failureCode: GitHubFailure.is(error) ? error.code : "local-error",
            retryAt: GitHubFailure.is(error) ? error.retryAt : undefined,
          });
          else {
            const outcome: SyncOutcome = { repositoryId: item.targetId, status: "failed", failureCode: "local-error",
              message: error.message, attemptedAt: new Date().toISOString() };
            checkpoint(tx, { kind: "repository", outcome });
          }
        });
      }
    }
  } catch (error) {
    pauseBulk(db, id, error instanceof RequestError && error.status === 423 ? "vault-locked" : "local-error");
  } finally {
    workers.delete(id);
  }
}
