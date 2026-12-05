"use client";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { isAmbiguousAccess, syncLabels, type ConnectionSyncResult, type SyncOutcome } from "@/lib/sync";
import { LocalApiError, localApi } from "./client-http";
import { PostForm } from "./post-form";
import { SyncRecovery } from "./sync-recovery";

export function BulkSync({ hasConnections, linked, summary, visibleRetries, children }: {
  hasConnections: boolean;
  linked: string[];
  summary: Array<SyncOutcome & { fullName: string }>;
  visibleRetries: string[];
  children: ReactNode;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ message: string; locked: boolean }>();
  const [visibleRun, setVisibleRun] = useState(false);
  const [result, setResult] = useState<{
    total: number;
    completed: number;
    locked: boolean;
    discovery?: Omit<ConnectionSyncResult, "outcomes">;
  }>();
  const succeeded = result && result.completed === result.total && !result.discovery?.discoveryErrors.length;
  const retries = summary.filter(item => item.status !== "complete" && linked.includes(item.repositoryId))
    .map(item => item.repositoryId);

  async function run(action: "bulk" | "connections", ids?: string[], visible = false) {
    setPending(true);
    setVisibleRun(visible);
    setError(undefined);
    setResult(undefined);
    try {
      const discovery = action === "connections"
        ? await localApi<ConnectionSyncResult>("/api/sync", { action })
        : undefined;
      const outcomes = discovery?.outcomes ?? await localApi<SyncOutcome[]>("/api/sync", { action, ids });
      const requested = ids && new Set(ids);
      const attempted = requested ? outcomes.filter(outcome => requested.has(outcome.repositoryId)) : outcomes;
      setResult({
        total: attempted.length,
        completed: attempted.filter(outcome => outcome.status === "complete").length,
        locked: attempted.some(outcome => outcome.failureCode === "vault-locked"),
        discovery,
      });
    }
    catch (error) {
      setError({ message: error instanceof Error ? error.message : "The bulk sync failed.",
        locked: error instanceof LocalApiError && error.status === 423 });
    }
    finally { setPending(false); router.refresh(); }
  }

  const feedback = <>
    {result && <Alert role={succeeded ? "status" : "alert"} variant={succeeded ? "default" : "destructive"}>
      <AlertTitle>{succeeded ? "Bulk sync completed successfully" : "Bulk sync incomplete"}</AlertTitle>
      <AlertDescription>
        <p>{result.completed} of {result.total} repositories synced successfully.</p>
        {result.locked && <SyncRecovery failure={{ failureCode: "vault-locked" }} />}
        {result.discovery && <p>New repositories added to the catalogue: {result.discovery.added}.</p>}
        {result.discovery?.discoveryErrors.map((failure, index) =>
          <p key={index}>{failure.connection} — {failure.message}</p>)}
      </AlertDescription>
    </Alert>}
    {error && <Alert variant="destructive">
      <AlertTitle>Bulk sync failed</AlertTitle>
      <AlertDescription>
        <p>{error.message}</p>
        {error.locked && <SyncRecovery failure={{ failureCode: "vault-locked" }} />}
      </AlertDescription>
    </Alert>}
  </>;

  if (!hasConnections && !summary.length) return children;
  return <>
    {visibleRetries.length > 0 && <PostForm className="mb-3" onSubmit={(event) => {
      event.preventDefault();
      void run("bulk", visibleRetries, true);
    }}><Button type="submit" variant="outline" disabled={pending}>
      Retry visible incomplete syncs ({visibleRetries.length})
    </Button></PostForm>}
    {visibleRun && <div className="mb-3">{pending ? <p role="status">Retrying visible repositories…</p> : feedback}</div>}
    {children}
    <section className="panel bulk-panel" aria-labelledby="bulk-heading" tabIndex={0}>
    <div className="section-heading">
      <h2 id="bulk-heading">Bulk sync</h2>
      {linked.length > 0 && <PostForm className="inline-actions" onSubmit={(event) => {
        event.preventDefault();
        void run("bulk");
      }}>
        <Button type="submit" disabled={pending}>{pending ? "Syncing repositories…" : "Sync all linked repositories"}</Button>
      </PostForm>}
      {hasConnections && <PostForm className="inline-actions" onSubmit={(event) => {
        event.preventDefault();
        void run("connections");
      }}>
        <Button type="submit" variant="outline" disabled={pending}>Discover and sync all connections</Button>
        <Link href="/vault">Vault</Link>
      </PostForm>}
    </div>
    {!visibleRun && feedback}
    {summary.length > 0 && <>
      <ul className="record-list">
        {summary.map(result => <li key={result.repositoryId}>
          <Link href={`/repositories/${encodeURIComponent(result.repositoryId)}`}>{result.fullName}</Link>
          <strong>{syncLabels[result.status]}</strong><span>{result.message}</span>
          {isAmbiguousAccess(result.failureCode) && linked.includes(result.repositoryId) &&
            <SyncRecovery failure={result} repositoryId={result.repositoryId} />}
        </li>)}
      </ul>
      {retries.length > 0 && <PostForm onSubmit={(event) => {
        event.preventDefault();
        void run("bulk", retries);
      }}><Button type="submit" variant="outline" disabled={pending}>Retry incomplete syncs</Button></PostForm>}
    </>}
    </section>
  </>;
}
