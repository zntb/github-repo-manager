"use client";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { syncLabels, type SyncOutcome } from "@/lib/sync";
import { LocalApiError, localApi } from "../../client-http";
import { PostForm } from "../../post-form";
import { SyncRecovery } from "../../sync-recovery";
import { useVaultActivity } from "../../vault-session";
import { SyncAccounts, type SyncAccount } from "../../sync-accounts";

const outcomeTitles: Record<SyncOutcome["status"], string> = {
  complete: "Sync completed successfully",
  partial: "Sync partially completed",
  failed: "Sync failed",
  deferred: "Sync deferred",
};

export function SyncRepository({ repositoryId, accounts, latest }: {
  repositoryId: string;
  accounts: SyncAccount[];
  latest?: SyncOutcome;
}) {
  const router = useRouter();
  const enabled = accounts.length > 0;
  const [accountIds, setAccountIds] = useState<string[]>();
  const [pending, setPending] = useState(false);
  useVaultActivity(pending, "sync");
  const [error, setError] = useState<{ message: string; locked: boolean }>();
  const [result, setResult] = useState<SyncOutcome>();
  const status = (result ?? latest)?.status;

  return <section className="panel" aria-labelledby="sync-heading">
    <h2 id="sync-heading">GitHub sync</h2>
    {!result && <p>{latest?.failureCode === "access-review" ? latest.message :
      latest ? `${syncLabels[latest.status]}. ${latest.message}` : "This repository has never been synced."}</p>}
    {!result && !error && enabled && latest && latest.status !== "complete" &&
      <SyncRecovery failure={latest} repositoryId={repositoryId} overview />}
    <SyncAccounts accounts={accounts} selected={accountIds} onChange={setAccountIds} disabled={pending} />
    {enabled ? <PostForm className="inline-actions" onSubmit={async (event) => {
      event.preventDefault();
      setPending(true);
      setError(undefined);
      setResult(undefined);
      try {
        const outcome = await localApi<SyncOutcome>("/api/sync", { repositoryId, accountIds });
        setResult(outcome);
      }
      catch (error) {
        setError({ message: error instanceof Error ? error.message : "The sync failed.",
          locked: error instanceof LocalApiError && error.status === 423 });
      }
      finally { setPending(false); router.refresh(); }
    }}>
      <Button type="submit" disabled={pending || accountIds?.length === 0}>{pending ? "Syncing…" : status && status !== "complete" ? "Retry sync" : "Sync from GitHub"}</Button>
      <Link href="/vault">Vault</Link>
    </PostForm> : <p>Import again through a GitHub credential to enable sync.</p>}
    {result && <Alert role={result.status === "complete" ? "status" : "alert"}
      variant={result.status === "complete" ? "default" : "destructive"}>
      <AlertTitle>{result.failureCode === "access-review" ? "Repository unavailable" : outcomeTitles[result.status]}</AlertTitle>
      <AlertDescription>
        <p>{result.message}</p>
        {result.status !== "complete" && <SyncRecovery failure={result} repositoryId={repositoryId} overview />}
      </AlertDescription>
    </Alert>}
    {error && <Alert variant="destructive">
      <AlertTitle>Sync failed</AlertTitle>
      <AlertDescription>
        <p>{error.message}</p>
        {error.locked && <SyncRecovery failure={{ failureCode: "vault-locked" }} />}
      </AlertDescription>
    </Alert>}
  </section>;
}
