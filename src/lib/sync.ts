export type SyncStatus = "complete" | "partial" | "failed" | "deferred";
export type CommitState = "unknown" | "current" | "stale" | "empty";

export interface CommitSnapshot {
  sha: string;
  subject: string;
  date: string | null;
  url: string;
}

export interface SyncOutcome {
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
