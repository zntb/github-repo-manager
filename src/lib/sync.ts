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

export interface ConnectionSyncResult {
  added: number;
  discoveryErrors: Array<{ connection: string; message: string }>;
  outcomes: SyncOutcome[];
}

export const syncLabels: Record<SyncStatus, string> = {
  complete: "Complete", partial: "Partial", failed: "Failed", deferred: "Deferred",
};

export const accessReviewMessage = "Review needed. GitHub could not confirm access or availability with any linked credential.";
