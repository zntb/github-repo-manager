"use client";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { syncLabels, type ConnectionSyncResult, type SyncOutcome } from "@/lib/sync";
import { localApi } from "./client-http";
import { PostForm } from "./post-form";

export function BulkSync({ hasConnections, linked, summary }: {
  hasConnections: boolean;
  linked: string[];
  summary: Array<SyncOutcome & { fullName: string }>;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    total: number;
    completed: number;
    discovery?: Omit<ConnectionSyncResult, "outcomes">;
  }>();
  const succeeded = result && result.completed === result.total && !result.discovery?.discoveryErrors.length;
  const retries = summary.filter(item => item.status !== "complete" && linked.includes(item.repositoryId))
    .map(item => item.repositoryId);

  async function run(action: "bulk" | "connections", ids?: string[]) {
    setPending(true);
    setError("");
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
        discovery,
      });
    }
    catch (error) { setError(error instanceof Error ? error.message : "The bulk sync failed."); }
    finally { setPending(false); router.refresh(); }
  }

  if (!hasConnections && !summary.length) return null;
  return <section className="panel bulk-panel" aria-labelledby="bulk-heading" tabIndex={0}>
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
    {result && <Alert role={succeeded ? "status" : "alert"} variant={succeeded ? "default" : "destructive"}>
      <AlertTitle>{succeeded ? "Bulk sync completed successfully" : "Bulk sync incomplete"}</AlertTitle>
      <AlertDescription>
        <p>{result.completed} of {result.total} repositories synced successfully.</p>
        {result.discovery && <p>New repositories added to the catalogue: {result.discovery.added}.</p>}
        {result.discovery?.discoveryErrors.map((failure, index) =>
          <p key={index}>{failure.connection} — {failure.message}</p>)}
      </AlertDescription>
    </Alert>}
    {error && <Alert variant="destructive">
      <AlertTitle>Bulk sync failed</AlertTitle>
      <AlertDescription>{error}</AlertDescription>
    </Alert>}
    {summary.length > 0 && <>
      <ul className="record-list">
        {summary.map(result => <li key={result.repositoryId}>
          <Link href={`/repositories/${encodeURIComponent(result.repositoryId)}`}>{result.fullName}</Link>
          <strong>{syncLabels[result.status]}</strong><span>{result.message}</span>
        </li>)}
      </ul>
      {retries.length > 0 && <PostForm onSubmit={(event) => {
        event.preventDefault();
        void run("bulk", retries);
      }}><Button type="submit" variant="outline" disabled={pending}>Retry incomplete syncs</Button></PostForm>}
    </>}
  </section>;
}
