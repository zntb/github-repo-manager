"use client";

import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { BackupStatus } from "@/lib/backup";
import { localApi } from "../client-http";

export function BackupPanel({ initial }: { initial: BackupStatus }) {
  const [{ latest: backup, lastVerified }, setBackups] = useState(initial);
  const [pending, setPending] = useState<"create" | "verify">();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function perform(action: "create" | "verify") {
    setPending(action);
    setError("");
    setNotice("");
    try {
      const status = await localApi<BackupStatus>("/api/backup", { action });
      setBackups(status);
      if (status.latest?.verifiedAt) setNotice(action === "create" ? "Verified backup created." : "Backup verified.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "The backup operation failed.");
    } finally { setPending(undefined); }
  }

  return <section className="panel" aria-labelledby="backups-heading">
    <h2 id="backups-heading">Backups</h2>
    <dl className="facts">
      <div><dt>Active database path</dt><dd><code>{initial.databasePath}</code></dd></div>
      {backup && <div><dt>Latest backup file</dt><dd><code>{backup.path}</code></dd></div>}
      <div><dt>Last verified backup</dt><dd>{lastVerified ?
        <><time dateTime={lastVerified.verifiedAt}>{lastVerified.verifiedAt.replace("T", " ").slice(0, 19)} UTC</time>
          {lastVerified.path !== backup?.path && <code className="block">{lastVerified.path}</code>}</> : "Unavailable"}</dd></div>
    </dl>
    <div className="inline-actions">
      <Button type="button" disabled={Boolean(pending)} onClick={() => void perform("create")}>
        {pending === "create" ? "Creating backup…" : "Create backup"}
      </Button>
      {backup && <Button type="button" variant="outline" disabled={Boolean(pending)} onClick={() => void perform("verify")}>
        {pending === "verify" ? "Verifying backup…" : "Verify backup"}
      </Button>}
    </div>
    {notice && <p role="status">{notice}</p>}
    {backup && !backup.verifiedAt && <Alert variant="destructive"><AlertDescription>
      This backup could not be verified. Create a new backup or use another verified copy for restore.
    </AlertDescription></Alert>}
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
  </section>;
}
