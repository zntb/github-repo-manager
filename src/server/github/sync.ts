import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import type { RemoteRepository } from "../../lib/repository";
import type { CommitSnapshot, SyncOutcome, SyncStatus } from "../../lib/sync";
import { type AppDatabase } from "../db";
import { credentials, repositories, repositoryCredentials, syncRecords } from "../db/schema";
import { RequestError } from "../http";
import { requireRepository } from "../repository-local";
import { readSecret } from "../vault";
import { GitHubFailure, github, type GitHubClient } from "./client";

type SnapshotClient = Pick<GitHubClient, "repository" | "latestCommit">;

interface StagedRead {
  metadata?: RemoteRepository;
  commit?: CommitSnapshot | null;
  error?: GitHubFailure;
}

interface Observation {
  id: string;
  revision: number;
  result: StagedRead;
}

function githubError(error: unknown) {
  if (error instanceof GitHubFailure) return error;
  throw error;
}

export async function readSnapshots(client: SnapshotClient, token: string, initial: RemoteRepository): Promise<StagedRead> {
  let metadata: RemoteRepository | undefined;
  async function fetchMetadata() {
    const next = await client.repository(token, metadata ?? initial);
    if (next.nodeId !== initial.nodeId) throw new GitHubFailure("unavailable");
    return next;
  }
  try {
    metadata = await fetchMetadata();
    try {
      return { metadata, commit: await client.latestCommit(token, metadata) };
    } catch (error) {
      const failure = githubError(error);
      if (failure.code !== "unavailable") throw failure;
      const refreshed = await fetchMetadata();
      const changed = refreshed.defaultBranch !== metadata.defaultBranch || refreshed.fullName !== metadata.fullName;
      metadata = refreshed;
      if (!changed) throw failure;
      return { metadata, commit: await client.latestCommit(token, metadata) };
    }
  } catch (error) {
    return { metadata, error: githubError(error) };
  }
}

export function repositorySyncRecords(db: AppDatabase, id?: string) {
  return db.select().from(syncRecords).where(id ? eq(syncRecords.repositoryId, id) : undefined).all();
}

function writeSnapshots(db: AppDatabase, initial: RemoteRepository & { id: string }, attempts: Observation[],
  best: Observation | undefined, attemptedAt: string): SyncOutcome {
  const repositoryId = initial.id;
  const at = new Date().toISOString();
  return db.transaction((tx) => {
    const current = requireRepository(tx, repositoryId);
    const existing = tx.select().from(syncRecords).where(eq(syncRecords.repositoryId, repositoryId)).get();
    if (best?.result.metadata && current.fullName !== initial.fullName && current.fullName !== best.result.metadata.fullName) {
      throw new RequestError(409, "Repository metadata changed during refresh. Try again.");
    }
    for (const observation of attempts) {
      const { id, revision, result } = observation;
      const credential = tx.select({ revision: credentials.revision }).from(credentials).where(eq(credentials.id, id)).get();
      const link = and(eq(repositoryCredentials.repositoryId, repositoryId), eq(repositoryCredentials.credentialId, id));
      if (credential?.revision !== revision || !tx.select().from(repositoryCredentials).where(link).get()) {
        if (observation === best) throw new RequestError(409, "A linked credential changed during refresh. Try again.");
        continue;
      }
      tx.update(repositoryCredentials).set({
        access: result.error?.code ?? "available",
        checkedAt: at,
        ...(result.error ? {} : { lastSuccessAt: at }),
      }).where(link).run();
    }
    const staged = best?.result;
    const complete = staged !== undefined && staged.commit !== undefined;
    const status: SyncStatus = complete ? "complete" : staged?.metadata ? "partial" :
      staged?.error?.code === "rate-limit" ? "deferred" : "failed";
    const message = complete ? staged.commit === null ? "GitHub confirmed the repository is empty." : "Repository refreshed." :
      staged?.error?.message ?? "No GitHub credentials are linked.";
    if (staged?.metadata) tx.update(repositories).set(staged.metadata).where(eq(repositories.id, repositoryId)).run();
    const update: Omit<typeof syncRecords.$inferInsert, "repositoryId"> = {
      status, message, attemptedAt, completedAt: complete ? at : existing?.completedAt,
      metadataCheckedAt: staged?.metadata ? at : existing?.metadataCheckedAt,
      commitCheckedAt: complete ? at : existing?.commitCheckedAt,
      commitState: complete ? staged.commit ? "current" : "empty" :
        existing && existing.commitState !== "unknown" ? "stale" : "unknown",
      commitSha: complete ? staged.commit?.sha ?? null : existing?.commitSha,
      commitSubject: complete ? staged.commit?.subject ?? null : existing?.commitSubject,
      commitDate: complete ? staged.commit?.date ?? null : existing?.commitDate,
      commitUrl: complete ? staged.commit?.url ?? null : existing?.commitUrl,
    };
    tx.insert(syncRecords).values({ repositoryId, ...update }).onConflictDoUpdate({ target: syncRecords.repositoryId, set: update }).run();
    return { repositoryId, status, message, attemptedAt };
  });
}

const alternate = new Set(["auth", "permission", "unavailable", "rate-limit"]);

async function runSync(db: AppDatabase, repositoryId: string, key: () => Buffer, client: SnapshotClient) {
  const attemptedAt = new Date().toISOString();
  const initial = requireRepository(db, repositoryId);
  const linked = db.select({ id: credentials.id, revision: credentials.revision, secretId: credentials.secretId })
    .from(repositoryCredentials).innerJoin(credentials, eq(credentials.id, repositoryCredentials.credentialId))
    .where(eq(repositoryCredentials.repositoryId, repositoryId))
    .orderBy(desc(repositoryCredentials.preferred), desc(repositoryCredentials.lastSuccessAt), asc(credentials.id)).all();
  const observations: Observation[] = [];
  let best: Observation | undefined;
  for (const credential of linked) {
    const dataKey = key();
    let token: string | undefined;
    try {
      token = readSecret(db, dataKey, credential.secretId, `credential:${credential.id}:token`);
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
    }
    const result = token === undefined ? { error: new GitHubFailure("auth") } : await readSnapshots(client, token, initial);
    const observation = { id: credential.id, revision: credential.revision, result };
    observations.push(observation);
    if (!best || !result.error || (!best.result.metadata && result.metadata)) best = observation;
    if (!result.error || !alternate.has(result.error.code)) break;
  }
  return writeSnapshots(db, initial, observations, best, attemptedAt);
}

const state = globalThis as typeof globalThis & {
  repositoryManagerSyncs?: WeakMap<AppDatabase, Map<string, Promise<SyncOutcome>>>;
};
const work = state.repositoryManagerSyncs ??= new WeakMap();

export function syncRepository(db: AppDatabase, id: string, key: () => Buffer, client: SnapshotClient = github) {
  let jobs = work.get(db);
  if (!jobs) { jobs = new Map(); work.set(db, jobs); }
  const current = jobs.get(id);
  if (current) return current;
  const job = runSync(db, id, key, client);
  jobs.set(id, job);
  const release = () => jobs.delete(id);
  void job.then(release, release);
  return job;
}
