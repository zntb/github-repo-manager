"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { syncLabels, type SyncOutcome } from "@/lib/sync";
import { localApi } from "./client-http";
import { PostForm } from "./post-form";

export function BulkSync({ linked, summary }: {
  linked: string[];
  summary: Array<SyncOutcome & { fullName: string }>;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const retries = summary.filter(item => item.status !== "complete" && linked.includes(item.repositoryId))
    .map(item => item.repositoryId);

  async function run(ids?: string[]) {
    setPending(true);
    setError("");
    try { await localApi("/api/sync", { action: "bulk", ids }); }
    catch (error) { setError(error instanceof Error ? error.message : "The bulk sync failed."); }
    finally { setPending(false); router.refresh(); }
  }

  if (!linked.length && !summary.length) return null;
  return <section className="panel bulk-panel" aria-labelledby="bulk-heading">
    <div className="section-heading">
      <h2 id="bulk-heading">Bulk sync</h2>
      {linked.length > 0 && <PostForm className="inline-actions" onSubmit={(event) => {
        event.preventDefault();
        void run();
      }}>
        <button disabled={pending}>{pending ? "Syncing repositories…" : "Sync all linked repositories"}</button>
        <Link href="/vault">Vault</Link>
      </PostForm>}
    </div>
    {summary.length > 0 && <>
      <ul className="record-list">
        {summary.map(result => <li key={result.repositoryId}>
          <Link href={`/repositories/${encodeURIComponent(result.repositoryId)}`}>{result.fullName}</Link>
          <strong>{syncLabels[result.status]}</strong><span>{result.message}</span>
        </li>)}
      </ul>
      {retries.length > 0 && <PostForm onSubmit={(event) => {
        event.preventDefault();
        void run(retries);
      }}><button type="submit" className="secondary-button" disabled={pending}>Retry incomplete syncs</button></PostForm>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
