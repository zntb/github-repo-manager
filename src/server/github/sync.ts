import "server-only";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import type { RemoteRepository } from "../../lib/repository";
import type { Detection } from "../../lib/stack";
import { accessReviewMessage, type CommitSnapshot, type SyncFailureCode, type SyncOutcome, type SyncStatus } from "../../lib/sync";
import type { AppDatabase, AppTransaction } from "../db";
import { credentials, detections, repositories, repositoryCredentials, syncRecords, validators } from "../db/schema";
import { RequestError } from "../http";
import { requireRepository } from "../repository-local";
import { readSecretBytes } from "../vault";
import { GitHubFailure, github, type GitHubClient, type SnapshotCache, type SnapshotValidator, type Token } from "./client";
import { detectorVersion, emptyDetection, reusableDetection, scanStack } from "./detector";

type SnapshotClient = Pick<GitHubClient, "repository" | "latestCommit"> & Partial<Pick<GitHubClient, "contents" | "languages">>;
type SyncCheckpoint = (tx: AppTransaction, outcome: SyncOutcome) => void;
interface SyncOptions {
  checkpoint?: SyncCheckpoint;
  fresh?: Map<string, RemoteRepository>;
  thorough?: boolean;
  accountIds?: string[];
}

interface StagedRead {
  metadata?: RemoteRepository;
  commit?: CommitSnapshot | null;
  unchanged?: boolean;
  error?: GitHubFailure;
  detection?: Detection;
  scanFailure?: GitHubFailure;
  scanPartialReason?: string;
}

interface Observation {
  id: string;
  revision: number;
  result: StagedRead;
  validation: SnapshotValidator[];
}

function githubError(error: unknown) {
  if (GitHubFailure.is(error)) return error;
  throw error;
}

function stageScore(result: StagedRead) {
  if (result.commit !== undefined) return result.detection?.status === "partial" ? 3 : 4;
  if (result.metadata) return 2;
  return result.error?.code === "rate-limit" ? 1 : 0;
}

function sameRepository(a: RemoteRepository, b: RemoteRepository) {
  return a.nodeId === b.nodeId && a.owner === b.owner && a.name === b.name && a.fullName === b.fullName &&
    a.webUrl === b.webUrl && a.description === b.description && a.visibility === b.visibility &&
    a.archived === b.archived && a.fork === b.fork && a.forkParent?.fullName === b.forkParent?.fullName &&
    a.forkParent?.webUrl === b.forkParent?.webUrl && a.defaultBranch === b.defaultBranch &&
    a.githubCreatedAt === b.githubCreatedAt && a.githubUpdatedAt === b.githubUpdatedAt &&
    a.githubPushedAt === b.githubPushedAt;
}

export async function readSnapshots(client: SnapshotClient, token: Token, initial: RemoteRepository, cache?: SnapshotCache,
  previous?: { repository: RemoteRepository; commit: CommitSnapshot | null },
  freshMetadata?: RemoteRepository): Promise<StagedRead> {
  let metadata: RemoteRepository | undefined;
  async function fetchMetadata(refresh = false) {
    const next = await client.repository(token, metadata ?? initial, refresh ? undefined : cache);
    if (next.nodeId !== initial.nodeId) throw new GitHubFailure("unavailable");
    return next;
  }
  try {
    const listed = freshMetadata?.nodeId === initial.nodeId ? freshMetadata : undefined;
    metadata = listed && (!listed.fork || listed.forkParent) ? listed : await fetchMetadata();
    if (previous && sameRepository(metadata, previous.repository)) {
      return { metadata, commit: previous.commit, unchanged: true };
    }
    try {
      return { metadata, commit: await client.latestCommit(token, metadata, cache) };
    } catch (error) {
      const failure = githubError(error);
      if (failure.code !== "unavailable") throw failure;
      const refreshed = await fetchMetadata(true);
      const changed = refreshed.defaultBranch !== metadata.defaultBranch || refreshed.fullName !== metadata.fullName;
      metadata = refreshed;
      if (!changed) throw failure;
      return { metadata, commit: await client.latestCommit(token, metadata, cache) };
    }
  } catch (error) {
    return { metadata, error: githubError(error) };
  }
}

export function repositorySyncRecords(db: AppDatabase, id?: string) {
  return db.select().from(syncRecords).where(id ? eq(syncRecords.repositoryId, id) : undefined).all();
}

function writeSnapshots(db: AppDatabase, initial: RemoteRepository & { id: string }, attempts: Observation[],
  best: Observation | undefined, attemptedAt: string, checkpoints: Set<SyncCheckpoint>): SyncOutcome {
  const repositoryId = initial.id;
  const at = new Date().toISOString();
  return db.transaction((tx) => {
    const current = requireRepository(tx, repositoryId);
    const existing = tx.select().from(syncRecords).where(eq(syncRecords.repositoryId, repositoryId)).get();
    if (best?.result.metadata && current.fullName !== initial.fullName && current.fullName !== best.result.metadata.fullName) {
      throw new RequestError(409, "Repository metadata changed during refresh. Try again.");
    }
    let unavailable = 0;
    let earliestRetry: number | null = null;
    for (const observation of attempts) {
      const { id, revision, result } = observation;
      const credential = tx.select({ revision: credentials.revision }).from(credentials).where(eq(credentials.id, id)).get();
      const link = and(eq(repositoryCredentials.repositoryId, repositoryId), eq(repositoryCredentials.credentialId, id));
      if (credential?.revision !== revision || !tx.select().from(repositoryCredentials).where(link).get()) {
        if (observation === best) throw new RequestError(409, "A linked credential changed during refresh. Try again.");
        continue;
      }
      const failure = result.error ?? result.scanFailure;
      if (!result.metadata && failure?.code === "unavailable") unavailable++;
      tx.update(repositoryCredentials).set({
        access: failure?.code ?? "available",
        checkedAt: at,
        ...(failure ? {} : { lastSuccessAt: at }),
      }).where(link).run();
      if (failure?.code === "rate-limit") {
        const delay = failure.retryAt ?? Date.now() + 60_000;
        tx.update(credentials).set({ rateLimitedUntil: delay }).where(eq(credentials.id, id)).run();
        if (failure.retryAt !== undefined) earliestRetry = Math.min(earliestRetry ?? failure.retryAt, failure.retryAt);
      }
      for (const entry of observation.validation) {
        tx.insert(validators).values({ ...entry, repositoryId, credentialId: id, credentialRevision: revision })
          .onConflictDoUpdate({ target: [validators.credentialId, validators.credentialRevision, validators.endpoint,
            validators.representation, validators.repositoryId], set: { etag: entry.etag, snapshot: entry.snapshot } }).run();
      }
    }
    const staged = best?.result;
    const commitVerified = staged !== undefined && staged.commit !== undefined;
    const complete = commitVerified && staged.detection?.status !== "partial";
    const status: SyncStatus = complete ? "complete" : staged?.metadata ? "partial" :
      staged?.error?.code === "rate-limit" ? "deferred" : "failed";
    const needsReview = status === "failed" && unavailable > 0 && unavailable === tx.select({ total: count() })
      .from(repositoryCredentials).where(eq(repositoryCredentials.repositoryId, repositoryId)).get()?.total;
    const failureCode: SyncFailureCode | null = complete ? null : needsReview ? "access-review" :
      staged?.error?.code ?? staged?.scanFailure?.code ?? (staged?.scanPartialReason ? "scan-partial" : "local-error");
    const retryAt = failureCode === "rate-limit" ? earliestRetry : null;
    const message = complete ? staged.unchanged ? "No changes since the last sync." :
      staged.commit === null ? "GitHub confirmed the repository is empty." : "Repository refreshed." :
      needsReview ? accessReviewMessage :
      staged?.scanPartialReason ? `Stack scan was partial. ${staged.scanPartialReason}` :
        staged?.error?.message ?? "No GitHub credentials are linked.";
    if (staged?.metadata) tx.update(repositories).set(staged.metadata).where(eq(repositories.id, repositoryId)).run();
    if (staged?.detection) {
      const previous = tx.select().from(detections).where(eq(detections.repositoryId, repositoryId)).get();
      if (staged.detection.status !== "partial" || staged.detection.evidence.length || !previous?.evidence.length) {
        tx.insert(detections).values({ repositoryId, ...staged.detection })
          .onConflictDoUpdate({ target: detections.repositoryId, set: staged.detection }).run();
      }
    }
    const update: Omit<typeof syncRecords.$inferInsert, "repositoryId"> = {
      status, message, failureCode, retryAt, attemptedAt, completedAt: complete ? at : existing?.completedAt,
      metadataCheckedAt: staged?.metadata ? at : existing?.metadataCheckedAt,
      commitCheckedAt: commitVerified && !staged?.unchanged ? at : existing?.commitCheckedAt,
      commitState: commitVerified ? staged.commit ? "current" : "empty" :
        existing && existing.commitState !== "unknown" ? "stale" : "unknown",
      commitSha: commitVerified ? staged.commit?.sha ?? null : existing?.commitSha,
      commitSubject: commitVerified ? staged.commit?.subject ?? null : existing?.commitSubject,
      commitDate: commitVerified ? staged.commit?.date ?? null : existing?.commitDate,
      commitUrl: commitVerified ? staged.commit?.url ?? null : existing?.commitUrl,
      syncedMetadata: complete && staged?.metadata ? staged.metadata : existing?.syncedMetadata ?? null,
    };
    tx.insert(syncRecords).values({ repositoryId, ...update }).onConflictDoUpdate({ target: syncRecords.repositoryId, set: update }).run();
    const outcome = { repositoryId, status, message, failureCode, retryAt, attemptedAt };
    for (const checkpoint of checkpoints) checkpoint(tx, outcome);
    return outcome;
  });
}

const alternate = new Set(["auth", "permission", "unavailable", "rate-limit"]);

function cacheFor(db: AppDatabase, repositoryId: string, credentialId: string, revision: number, ignore = false) {
  const validation: SnapshotValidator[] = [];
  const cache: SnapshotCache = {
    read: (endpoint, representation) => ignore ? undefined : db.select().from(validators).where(and(
      eq(validators.repositoryId, repositoryId), eq(validators.credentialId, credentialId),
      eq(validators.credentialRevision, revision), eq(validators.endpoint, endpoint),
      eq(validators.representation, representation),
    )).get(),
    stage: (entry) => validation.push(entry),
  };
  return { cache, validation };
}

async function runSync(db: AppDatabase, repositoryId: string, key: () => Buffer, client: SnapshotClient,
  checkpoints: Set<SyncCheckpoint>, { fresh, thorough, accountIds }: SyncOptions) {
  const attemptedAt = new Date().toISOString();
  const initial = requireRepository(db, repositoryId);
  const previous = db.select().from(detections).where(eq(detections.repositoryId, repositoryId)).get();
  const existing = db.select().from(syncRecords).where(eq(syncRecords.repositoryId, repositoryId)).get();
  let baseline: { repository: RemoteRepository; commit: CommitSnapshot | null } | undefined;
  if (!thorough && existing?.status === "complete" && existing.syncedMetadata) {
    if (existing.commitState === "current" && existing.commitSha && existing.commitSubject !== null &&
      existing.commitUrl && previous && reusableDetection(previous, existing.commitSha)) {
      baseline = { repository: existing.syncedMetadata, commit: { sha: existing.commitSha,
        subject: existing.commitSubject, date: existing.commitDate, url: existing.commitUrl } };
    } else if (existing.commitState === "empty" && previous?.status === "empty" &&
      previous.version === detectorVersion) {
      baseline = { repository: existing.syncedMetadata, commit: null };
    }
  }
  const linked = db.select({ id: credentials.id, revision: credentials.revision, secretId: credentials.secretId,
    rateLimitedUntil: credentials.rateLimitedUntil })
    .from(repositoryCredentials).innerJoin(credentials, eq(credentials.id, repositoryCredentials.credentialId))
    .where(and(eq(repositoryCredentials.repositoryId, repositoryId), accountIds && inArray(credentials.accountId, accountIds)))
    .orderBy(desc(repositoryCredentials.preferred), desc(repositoryCredentials.lastSuccessAt), asc(credentials.id)).all();
  if (accountIds && !linked.length) throw new RequestError(409, "The selected accounts are no longer linked to this repository.");
  const observations: Observation[] = [];
  let best: Observation | undefined;
  for (const credential of linked) {
    const dataKey = key();
    const { cache, validation } = cacheFor(db, repositoryId, credential.id, credential.revision, thorough);
    if (credential.rateLimitedUntil && credential.rateLimitedUntil > Date.now()) {
      const observation = { id: credential.id, revision: credential.revision, validation,
        result: { error: new GitHubFailure("rate-limit", undefined, credential.rateLimitedUntil) } };
      observations.push(observation);
      if (!best || stageScore(observation.result) > stageScore(best.result)) best = observation;
      continue;
    }
    let token: Buffer | undefined;
    try {
      token = readSecretBytes(db, dataKey, credential.secretId, `credential:${credential.id}:token`);
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
    }
    let result: StagedRead;
    try {
      result = token === undefined ? { error: new GitHubFailure("auth") } :
        await readSnapshots(client, token, initial, cache, baseline, thorough ? undefined : fresh?.get(credential.id));
      if (result.commit === null) result.detection = emptyDetection(new Date().toISOString());
      if (token !== undefined && result.commit && result.metadata && client.contents && client.languages &&
        (thorough || !reusableDetection(previous, result.commit.sha))) {
        const scan = await scanStack({ contents: client.contents.bind(client), languages: client.languages.bind(client) },
          token, result.metadata, result.commit.sha);
        result.detection = scan.detection;
        result.scanFailure = scan.failure;
        result.scanPartialReason = scan.partialReason;
      }
    } finally {
      token?.fill(0);
    }
    const observation = { id: credential.id, revision: credential.revision, result, validation };
    observations.push(observation);
    if (!best || stageScore(result) > stageScore(best.result)) best = observation;
    const failure = result.error ?? result.scanFailure;
    if (!failure || !alternate.has(failure.code)) break;
  }
  return writeSnapshots(db, initial, observations, best, attemptedAt, checkpoints);
}

type SyncJob = { promise: Promise<SyncOutcome>; checkpoints: Set<SyncCheckpoint>; scope: string };
const state = globalThis as typeof globalThis & {
  repositoryManagerSyncs?: WeakMap<AppDatabase, Map<string, SyncJob>>;
};
const work = state.repositoryManagerSyncs ??= new WeakMap();

export function syncRepository(db: AppDatabase, id: string, key: () => Buffer, client: SnapshotClient = github,
  options: SyncOptions = {}) {
  const { checkpoint, accountIds } = options;
  const scope = JSON.stringify(accountIds?.toSorted() ?? null);
  let jobs = work.get(db);
  if (!jobs) { jobs = new Map(); work.set(db, jobs); }
  const current = jobs.get(id);
  if (current) {
    if (current.scope !== scope) {
      throw new RequestError(409, "This repository is syncing with a different account selection. Try again when it finishes.");
    }
    if (checkpoint) current.checkpoints.add(checkpoint);
    return current.promise;
  }
  const checkpoints = new Set(checkpoint ? [checkpoint] : []);
  const job = runSync(db, id, key, client, checkpoints, options);
  jobs.set(id, { promise: job, checkpoints, scope });
  const release = () => jobs.delete(id);
  void job.then(release, release);
  return job;
}
