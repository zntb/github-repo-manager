"use client";

import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { BackupStatus, RestoreReport } from "@/lib/backup";
import { localApi } from "../client-http";
import { RestoreResults } from "./restore-results";

function Timestamp({ value }: { value: string }) {
  return value ? <time dateTime={value}>{value.replace("T", " ").slice(0, 19)} UTC</time> : <>Unknown</>;
}

type Action = "create" | "verify" | "tryRestore" | "checkVault";

export function BackupPanel({ initial }: { initial: BackupStatus }) {
  const [{ backups }, setBackups] = useState(initial);
  const [pending, setPending] = useState<{ action: Action; id?: string }>();
  const [result, setResult] = useState<{ id: string; report: RestoreReport }>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const lastVerified = backups.filter(copy => copy.availability === "available" && copy.verifiedAt)
    .sort((a, b) => b.verifiedAt!.localeCompare(a.verifiedAt!))[0];

  async function perform(action: Action, backupId?: string, passphrase?: string) {
    setPending({ action, id: backupId });
    setError("");
    setNotice("");
    if (action !== "checkVault") setResult(undefined);
    try {
      if (backupId && (action === "tryRestore" || action === "checkVault")) {
        const report = await localApi<RestoreReport>("/api/backup", { action, backupId, passphrase });
        setResult({ id: backupId, report });
      } else {
        const status = await localApi<BackupStatus>("/api/backup", { action, backupId });
        setBackups(status);
        if (action === "create") setNotice("Verified backup created.");
        else if (status.backups.find(copy => copy.id === backupId)?.verifiedAt) setNotice("Backup verified.");
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "The backup operation failed.");
    } finally { setPending(undefined); }
  }

  return <section className="panel" aria-labelledby="backups-heading">
    <div className="section-heading">
      <h2 id="backups-heading">Backups</h2>
      <Button type="button" disabled={Boolean(pending)} onClick={() => void perform("create")}>
        {pending?.action === "create" ? "Creating backup…" : "Create backup"}
      </Button>
    </div>
    <dl className="facts">
      <div><dt>Active database path</dt><dd><code>{initial.databasePath}</code></dd></div>
      <div><dt>Last verified backup</dt><dd>{lastVerified?.verifiedAt ?
        <><Timestamp value={lastVerified.verifiedAt} />
          {lastVerified.id !== backups[0]?.id && <code className="block">{lastVerified.path}</code>}</> : "Unavailable"}</dd></div>
    </dl>
    {backups.length === 0 ? <p>No managed backups yet.</p> :
      <p>Verify any available backup or try restoring it in a temporary folder. The test copy is deleted afterwards.</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {backups.map((copy, index) => {
      const active = pending?.id === copy.id ? pending.action : undefined;
      const available = copy.availability === "available";
      const disabled = !available || Boolean(pending);
      return <article key={copy.id} aria-labelledby={copy.id} className="mt-4 border-t pt-4">
        <div className="section-heading">
          <h3 id={copy.id} className="font-semibold">{index === 0 ? "Latest backup" : "Backup"} · <Timestamp value={copy.createdAt} /></h3>
          <Badge variant={available && copy.verifiedAt ? "secondary" : "destructive"}>
            {available ? (copy.verifiedAt ? "Available" : "Verification failed") : copy.availability === "missing" ? "Missing" : "Unavailable"}
          </Badge>
        </div>
        <dl className="my-3 grid gap-2 text-sm">
          <div><dt className="sr-only">{index === 0 ? "Latest backup file" : "Backup file"}</dt><dd><code>{copy.path}</code></dd></div>
          <div className="flex flex-wrap gap-x-4 text-muted-foreground">
            <dt className="sr-only">Size</dt><dd>{copy.size === null ? "Size unknown" : `${copy.size.toLocaleString("en-US")} bytes`}</dd>
            <dt>Last verified</dt><dd>{copy.verifiedAt ? <Timestamp value={copy.verifiedAt} /> : "Unavailable"}</dd>
          </div>
        </dl>
        {!available ? <p className="mb-3">This file is missing or inaccessible. Choose another backup or reload after restoring access.</p>
          : !copy.verifiedAt && <Alert className="mb-3" variant="destructive"><AlertDescription>
            This backup could not be verified. Create a new backup or use another verified copy for restore.
          </AlertDescription></Alert>}
        <div className="inline-actions">
          <Button type="button" variant="outline" disabled={disabled} onClick={() => void perform("verify", copy.id)}>
            {active === "verify" ? "Verifying backup…" : "Verify backup"}
          </Button>
          <Button type="button" variant="outline" disabled={disabled} onClick={() => void perform("tryRestore", copy.id)}>
            {active === "tryRestore" ? "Trying restore…" : "Try restore"}
          </Button>
        </div>
        {result?.id === copy.id && <RestoreResults report={result.report} busy={Boolean(pending)}
          check={passphrase => void perform("checkVault", copy.id, passphrase)} />}
      </article>;
    })}
  </section>;
}
