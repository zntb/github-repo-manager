import Link from "next/link";
import { isAmbiguousAccess, type SyncFailure } from "@/lib/sync";

const retryDate = new Intl.DateTimeFormat("en", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "UTC",
});

export function SyncRecovery({ failure, repositoryId, overview = false }: {
  failure: SyncFailure;
  repositoryId?: string;
  overview?: boolean;
}) {
  const repositoryHref = repositoryId && `/repositories/${encodeURIComponent(repositoryId)}`;
  if (overview && repositoryHref && failure.failureCode === "access-review") {
    return <p>The repository may have been deleted, moved, or made private.{" "}
      <Link href={`${repositoryHref}#repository-credentials`}>Review access</Link>
      {" or "}<Link href="#local-removal">review local removal</Link>.</p>;
  }
  if (repositoryHref && isAmbiguousAccess(failure.failureCode)) {
    return <Link href={`${repositoryHref}#repository-credentials`}>Review access</Link>;
  }
  switch (failure.failureCode) {
    case "vault-locked":
      return <Link href="/vault">Unlock vault</Link>;
    case "auth":
    case "permission":
      return <Link href="/connections">Check connection</Link>;
    case "scan-partial":
      if (repositoryHref) return <Link href={`${repositoryHref}?section=stack`}>Review stack scan</Link>;
      break;
    case "rate-limit": {
      const date = failure.retryAt == null ? null : new Date(failure.retryAt);
      if (date && Number.isFinite(date.getTime())) {
        return <span>Next eligible retry <time dateTime={date.toISOString()}>{retryDate.format(date)} UTC</time></span>;
      }
      break;
    }
  }
  return repositoryHref && !overview ? <Link href={`${repositoryHref}#sync-heading`}>Review sync</Link> : null;
}
