"use client";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { syncLabels, type SyncOutcome } from "@/lib/sync";
import { localApi } from "../../client-http";
import { PostForm } from "../../post-form";

export function SyncRepository({ repositoryId, enabled, latest }: {
  repositoryId: string;
  enabled: boolean;
  latest?: SyncOutcome;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  return <section className="panel" aria-labelledby="sync-heading">
    <h2 id="sync-heading">GitHub sync</h2>
    <p role="status">{latest ? `${syncLabels[latest.status]}. ${latest.message}` : "This repository has never been synced."}</p>
    {enabled ? <PostForm className="inline-actions" onSubmit={async (event) => {
      event.preventDefault();
      setPending(true);
      setError("");
      try { await localApi("/api/sync", { repositoryId }); }
      catch (error) { setError(error instanceof Error ? error.message : "The sync failed."); }
      finally { setPending(false); router.refresh(); }
    }}>
      <Button type="submit" disabled={pending}>{pending ? "Syncing…" : latest && latest.status !== "complete" ? "Retry sync" : "Sync from GitHub"}</Button>
      <Link href="/vault">Vault</Link>
    </PostForm> : <p>Import again through a GitHub credential to enable sync.</p>}
    {error && <Alert><AlertDescription>{error}</AlertDescription></Alert>}
  </section>;
}
