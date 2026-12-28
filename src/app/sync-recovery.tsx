import { UnlockVaultLink } from "./vault-controls";
import Link from "next/link";
import { isAmbiguousAccess, type SyncFailure } from "@/lib/sync";
import { LocalTime } from "./local-time";
import { RepositoryLink } from "./repository-link";

export function SyncRecovery({ failure, repositoryId, overview = false, bulk = false }: {
  failure: SyncFailure;
  repositoryId?: string;
  overview?: boolean;
  bulk?: boolean;
}) {
  if (overview && repositoryId && failure.failureCode === "access-review") {
    return <p>The repository may have been deleted, moved, or made private.{" "}
      <RepositoryLink id={repositoryId} anchor="repository-credentials">Review access</RepositoryLink>
      {" or "}<Link href="#local-removal">review local removal</Link>.</p>;
  }
  if (repositoryId && isAmbiguousAccess(failure.failureCode)) {
    return <RepositoryLink bulk={bulk} id={repositoryId} anchor="repository-credentials">Review access</RepositoryLink>;
  }
  switch (failure.failureCode) {
    case "vault-locked":
      return <UnlockVaultLink />;
    case "auth":
    case "permission":
      return <Link href="/connections">Check connection</Link>;
    case "scan-partial":
      if (repositoryId) return <RepositoryLink bulk={bulk} id={repositoryId} section="stack">Review stack scan</RepositoryLink>;
      break;
    case "rate-limit": {
      if (failure.retryAt != null) {
        return <span>Next eligible retry <LocalTime value={failure.retryAt} /></span>;
      }
      break;
    }
  }
  return repositoryId && !overview ? <RepositoryLink bulk={bulk} id={repositoryId} anchor="sync-heading">Review sync</RepositoryLink> : null;
}
