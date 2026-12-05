import "server-only";
import { eq, inArray } from "drizzle-orm";
import type { SyncOutcome } from "../../lib/sync";
import type { AppDatabase } from "../db";
import { bulkResults, repositories, repositoryCredentials } from "../db/schema";
import { RequestError } from "../http";
import { discoverConnectedRepositories } from "./imports";
import { syncRepository } from "./sync";

const state = globalThis as typeof globalThis & { repositoryManagerBulk?: WeakSet<AppDatabase> };
const running = state.repositoryManagerBulk ??= new WeakSet();

export function bulkSummary(db: AppDatabase) {
  return db.select({
    repositoryId: bulkResults.repositoryId, status: bulkResults.status, message: bulkResults.message,
    failureCode: bulkResults.failureCode, retryAt: bulkResults.retryAt,
    attemptedAt: bulkResults.attemptedAt, fullName: repositories.fullName,
  }).from(bulkResults).innerJoin(repositories, eq(repositories.id, bulkResults.repositoryId))
    .orderBy(bulkResults.position, repositories.fullName, repositories.id).all();
}

export async function bulkSync(db: AppDatabase, key: () => Buffer, requested?: string[], discover = false) {
  if (running.has(db)) throw new RequestError(409, "A bulk sync is already running.");
  running.add(db);
  try {
    const discovery = discover ? await discoverConnectedRepositories(db, key) : undefined;
    const chosen = db.selectDistinct({ id: repositories.id, fullName: repositories.fullName }).from(repositories)
      .innerJoin(repositoryCredentials, eq(repositoryCredentials.repositoryId, repositories.id))
      .where(requested ? inArray(repositories.id, requested) : undefined).orderBy(repositories.fullName, repositories.id).all();
    if (!chosen.length && !discover) throw new RequestError(409, "No selected repositories have a linked credential.");
    const outcomes: SyncOutcome[] = [];
    for (const { id } of chosen) {
      try { outcomes.push(await syncRepository(db, id, key)); }
      catch (error) {
        const locked = error instanceof RequestError && error.status === 423;
        outcomes.push({ repositoryId: id, status: locked ? "deferred" : "failed",
          failureCode: locked ? "vault-locked" : "local-error",
          message: error instanceof RequestError ? error.message : "The repository could not be refreshed.",
          attemptedAt: new Date().toISOString() });
      }
    }
    db.transaction((tx) => {
      const locations = requested ? new Map(tx.select().from(bulkResults).all().map(row => [row.repositoryId, row.position])) : new Map<string, number>();
      if (requested) tx.delete(bulkResults).where(inArray(bulkResults.repositoryId, requested)).run();
      else tx.delete(bulkResults).run();
      outcomes.forEach((outcome, position) => {
        if (tx.select({ id: repositories.id }).from(repositories).where(eq(repositories.id, outcome.repositoryId)).get()) {
          tx.insert(bulkResults).values({ ...outcome, position: locations.get(outcome.repositoryId) ?? position }).run();
        }
      });
    });
    return { summary: bulkSummary(db), outcomes, discovery };
  } finally { running.delete(db); }
}
