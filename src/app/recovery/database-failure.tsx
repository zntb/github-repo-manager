"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { localApi } from "../client-http";
import { PostForm } from "../post-form";

function RetryBackup({ folder }: { folder: string }) {
  const router = useRouter();
  const [choosing, setChoosing] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");

  async function retry(destination?: string) {
    setPending(true);
    setFailure("");
    try {
      await localApi("/api/backup", { action: "retryUpdate", folder: destination });
      router.refresh();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The update could not finish. Try again.");
      setPending(false);
    }
  }

  return <>
    <p>No migrations have run. The last backup attempt used <code>{folder}</code>.</p>
    <PostForm busy={pending} className="form-stack" onSubmit={event => {
      event.preventDefault();
      void retry(choosing ? String(new FormData(event.currentTarget).get("folder")).trim() : undefined);
    }}>
      {choosing && <>
        <label htmlFor="upgrade-folder">Full path to an existing local backup folder</label>
        <Input id="upgrade-folder" name="folder" required autoComplete="off" />
        <p>Choose a private folder. This copy includes your notes and encrypted vault. Future backups use the default folder.</p>
      </>}
      <div className="inline-actions">
        <Button type="submit">{pending ? "Checking backup and updating…" : "Retry backup"}</Button>
        <Button type="button" variant="outline" onClick={() => { setChoosing(!choosing); setFailure(""); }}>
          {choosing ? "Use default folder" : "Choose backup folder"}
        </Button>
      </div>
    </PostForm>
    {failure && <p role="alert">{failure}</p>}
  </>;
}

export function DatabaseFailure({ error, recoveryPage = false }: {
  error: { title: string; detail: string; path: string; backupFolder?: string }; recoveryPage?: boolean;
}) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const Heading = recoveryPage ? "h2" : "h1";
  return <Alert variant="destructive">
    <AlertTitle><Heading ref={heading} tabIndex={-1}>{error.title}</Heading></AlertTitle>
    <AlertDescription>
      <p>{error.detail}</p>
      <p>Database path <code>{error.path}</code></p>
      {error.backupFolder && <RetryBackup folder={error.backupFolder} />}
      <div className="inline-actions">
        {!error.backupFolder && <Button type="button" variant="outline" onClick={() => router.refresh()}>Try again</Button>}
        {!recoveryPage && <Link href="/recovery">Backup and recovery</Link>}
      </div>
    </AlertDescription>
  </Alert>;
}
