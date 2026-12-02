"use client";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { syncLabels, type SyncOutcome } from "@/lib/sync";
import { localApi } from "../../client-http";
import { PostForm } from "../../post-form";

const outcomeTitles: Record<SyncOutcome["status"], string> = {
  complete: "Sync completed successfully",
  partial: "Sync partially completed",
  failed: "Sync failed",
  deferred: "Sync deferred",
};

export function SyncRepository({ repositoryId, enabled, latest }: {
  repositoryId: string;
  enabled: boolean;
  latest?: SyncOutcome;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<SyncOutcome>();
  const status = (result ?? latest)?.status;

  return <section className="panel" aria-labelledby="sync-heading">
    <h2 id="sync-heading">GitHub sync</h2>
    {!result && <p>{latest ? `${syncLabels[latest.status]}. ${latest.message}` : "This repository has never been synced."}</p>}
    {enabled ? <PostForm className="inline-actions" onSubmit={async (event) => {
      event.preventDefault();
      setPending(true);
      setError("");
      setResult(undefined);
      try {
        const outcome = await localApi<SyncOutcome>("/api/sync", { repositoryId });
        setResult(outcome);
      }
      catch (error) { setError(error instanceof Error ? error.message : "The sync failed."); }
      finally { setPending(false); router.refresh(); }
    }}>
      <Button type="submit" disabled={pending}>{pending ? "Syncing…" : status && status !== "complete" ? "Retry sync" : "Sync from GitHub"}</Button>
      <Link href="/vault">Vault</Link>
    </PostForm> : <p>Import again through a GitHub credential to enable sync.</p>}
    {result && <Alert role={result.status === "complete" ? "status" : "alert"}
      variant={result.status === "complete" ? "default" : "destructive"}>
      <AlertTitle>{outcomeTitles[result.status]}</AlertTitle>
      <AlertDescription>{result.message}</AlertDescription>
    </Alert>}
    {error && <Alert variant="destructive">
      <AlertTitle>Sync failed</AlertTitle>
      <AlertDescription>{error}</AlertDescription>
    </Alert>}
  </section>;
}
