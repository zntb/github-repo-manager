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
  status: SyncStatus;
  message: string;
  attemptedAt: string;
}

export type BulkMode = "linked" | "connections" | "selected" | "visible";
export type BulkStatus = "running" | "paused" | "completed" | "cancelled";
export type BulkPhase = "discovery" | "repositories";
export type BulkPauseReason = "vault-locked" | "interrupted" | "local-error";
export type BulkItemResult =
  | { kind: "repository"; outcome: SyncOutcome }
  | ({ kind: "connection"; added: number; error?: string } & SyncFailure);

export interface BulkRun {
  id: string;
  mode: BulkMode;
  status: BulkStatus;
  phase: BulkPhase;
  cancelRequested: boolean;
  pauseReason: BulkPauseReason | null;
  total: number;
  processed: number;
  completed: number;
  current: string | null;
  discovery: { total: number; processed: number; added: number;
    errors: Array<SyncFailure & { id: string; connection: string; message: string }> };
}

export interface BulkState {
  run: BulkRun | null;
  summary: Array<SyncOutcome & { fullName: string; linked: boolean }>;
  report: { page: number; pages: number };
  hasIncomplete: boolean;
}

export const syncLabels: Record<SyncStatus, string> = {
  complete: "Complete", partial: "Partial", failed: "Failed", deferred: "Deferred",
};

export const accessReviewMessage = "Review needed. GitHub could not confirm access or availability with any linked credential.";
