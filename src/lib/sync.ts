export type SyncStatus = "complete" | "partial" | "failed" | "deferred";
export type CommitState = "unknown" | "current" | "stale" | "empty";

export type GitHubErrorCode = "auth" | "permission" | "unavailable" | "conflict" | "rate-limit" |
  "timeout" | "offline" | "upstream" | "invalid-response" | "empty";
export type SyncFailureCode = GitHubErrorCode | "vault-locked" | "access-review" | "scan-partial" | "local-error";

export interface SyncFailure {
  failureCode?: SyncFailureCode | null;
  retryAt?: number | null;
}

export function isAmbiguousAccess(code: SyncFailure["failureCode"]) {
  return code === "access-review" || code === "unavailable";
}

export interface CommitSnapshot {
  sha: string;
  subject: string;
  date: string | null;
  url: string;
}

export interface SyncOutcome extends SyncFailure {
  repositoryId: string;
  unchanged?: boolean;
  status: SyncStatus;
  message: string;
  attemptedAt: string;
}

export type BulkMode = "linked" | "connections" | "connections-full" | "selected" | "visible";
export type BulkStatus = "running" | "paused" | "completed" | "cancelled";
export type BulkPhase = "discovery" | "repositories";
export type BulkPauseReason = "vault-locked" | "interrupted" | "local-error";
export type BulkItemResult =
  | { kind: "repository"; outcome: SyncOutcome }
  | ({ kind: "connection"; added: number; error?: string } & SyncFailure);

export interface UnavailableRepository {
  repositoryId: string;
  fullName: string;
  fork: boolean;
  revision: number;
  attemptedAt: string;
}

export interface BulkRun {
  id: string;
  startedAt: string | null;
  logins: string[] | null;
  accountIds: string[] | null;
  mode: BulkMode;
  status: BulkStatus;
  phase: BulkPhase;
  cancelRequested: boolean;
  pauseReason: BulkPauseReason | null;
  total: number;
  processed: number;
  completed: number;
  unavailable: UnavailableRepository[];
  current: string | null;
  discovery: { total: number; processed: number; added: number;
    errors: Array<SyncFailure & { id: string; connection: string; message: string }> };
}

export interface RetryOption {
  repositoryId: string;
  accountId: string;
  waitUntil: number | null;
}

/** One ready credential among the selected accounts is enough for a shared repository. */
export function retrySelection(options: RetryOption[], accountIds?: string[]) {
  const selected = accountIds && new Set(accountIds);
  const earliest = new Map<string, number>();
  for (const { repositoryId, accountId, waitUntil } of options) {
    if (selected && !selected.has(accountId)) continue;
    earliest.set(repositoryId, Math.min(earliest.get(repositoryId) ?? Infinity, waitUntil ?? 0));
  }
  const ready = new Set<string>();
  let next: number | null = null;
  for (const [id, time] of earliest) {
    if (!time) ready.add(id);
    else if (next === null || time < next) next = time;
  }
  return { ready, waiting: earliest.size - ready.size, next };
}

export interface BulkState {
  run: BulkRun | null;
  summary: Array<SyncOutcome & { fullName: string; linked: boolean }>;
  report: { page: number; pages: number; latest: boolean;
    counts: Record<"refreshed" | "unchanged" | "partial" | "failed" | "deferred", number> };
  retries: RetryOption[];
}

export const syncLabels: Record<SyncStatus, string> = {
  complete: "Complete", partial: "Partial", failed: "Failed", deferred: "Deferred",
};

export const accessReviewMessage = "Review needed. GitHub could not confirm access or availability with any linked credential.";

/** Short cause of the last sync attempt, for catalogue rows that need attention. */
export const syncFailureCauses: Record<SyncFailureCode, string> = {
  auth: "GitHub rejected the credential.",
  permission: "The credential lacks a required permission.",
  unavailable: "GitHub could not confirm the repository.",
  conflict: "The repository changed during the sync.",
  "rate-limit": "GitHub rate limit reached.",
  timeout: "GitHub did not answer in time.",
  offline: "GitHub is unreachable.",
  upstream: "GitHub returned an error.",
  "invalid-response": "GitHub returned unexpected data.",
  empty: "The repository is empty.",
  "vault-locked": "The vault is locked.",
  "access-review": "GitHub could not confirm access.",
  "scan-partial": "The stack scan did not finish.",
  "local-error": "The sync could not be saved locally.",
};

export function syncFailureCause(code?: SyncFailureCode | null) {
  return code ? syncFailureCauses[code] : undefined;
}
