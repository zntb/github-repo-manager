"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PostForm } from "../post-form";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import type { DiscoveryEntry } from "@/lib/repository";
import { localApi } from "../client-http";
import type { Connection } from "../connections/page";

interface PageResult { entries: DiscoveryEntry[]; next: number | null }
interface ImportResult { saved: string[]; errors: Array<{ nodeId: string; message: string }> }

export default function ImportPage() {
  const [connections, setConnections] = useState<Connection[]>();
  const [credentialId, setCredentialId] = useState("");
  const [result, setResult] = useState<PageResult>();
  const [history, setHistory] = useState([1]);
  const [lookup, setLookup] = useState<DiscoveryEntry[]>([]);
  const [selected, setSelected] = useState<Map<string, DiscoveryEntry>>(new Map());
  const [accountEntries, setAccountEntries] = useState<Map<string, DiscoveryEntry>>();
  const [selectingAll, setSelectingAll] = useState(false);
  const [imported, setImported] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    localApi<Connection[]>("/api/credentials").then((next) => {
      setConnections(next);
      setCredentialId(next[0]?.id ?? "");
    }).catch(() => setError("The credentials could not be loaded."));
  }, []);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setError("");
    setMessage("");
    try { await action(); }
    catch (error) { setError(error instanceof Error ? error.message : "The request could not be completed."); }
    finally { setPending(false); }
  }

  async function discover(pages: number[]) {
    await run(async () => {
      setResult(await localApi<PageResult>("/api/import", { action: "discover", credentialId, page: pages.at(-1) }));
      setHistory(pages);
    });
  }

  async function direct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("lookup");
    await run(async () => {
      const { entries } = await localApi<{ entries: DiscoveryEntry[] }>("/api/import", { action: "lookup", credentialId, lookup: value });
      setLookup(entries);
    });
  }

  async function save() {
    await run(async () => {
      const entries = [...selected.values()];
      const saved: string[] = [];
      const errors: ImportResult["errors"] = [];
      for (let offset = 0; offset < entries.length; offset += 100) {
        const batch = entries.slice(offset, offset + 100).map(({ nodeId, fullName }) => ({ nodeId, fullName }));
        const result = await localApi<ImportResult>("/api/import", { action: "import", credentialId, entries: batch });
        saved.push(...result.saved);
        errors.push(...result.errors);
        if (result.errors.length) break;
      }
      const next = new Map(selected);
      for (const nodeId of saved) next.delete(nodeId);
      setSelected(next);
      setImported((previous) => new Set([...previous, ...saved]));
      setMessage(`${saved.length} selected ${saved.length === 1 ? "repository saved" : "repositories saved"}.`);
      if (errors.length) setError(errors.map(({ nodeId, message }) =>
        `${selected.get(nodeId)?.fullName ?? "Repository"}: ${message}`).join(" "));
    });
  }

  const entries = [...new Map([...(result?.entries ?? []), ...lookup].map(entry => [entry.nodeId, entry])).values()];
  const allAccountSelected = Boolean(accountEntries?.size && [...accountEntries.keys()].every(id => selected.has(id)));

  async function toggleAccountSelection(checked: boolean) {
    if (!checked) {
      setSelectingAll(false);
      setSelected(new Map());
      setAccountEntries(undefined);
      setMessage("Repository selection cleared.");
      return;
    }
    setSelectingAll(true);
    await run(async () => {
      const found = new Map<string, DiscoveryEntry>();
      let page: number | null = 1;
      while (page !== null) {
        const current: PageResult = await localApi<PageResult>("/api/import", { action: "discover", credentialId, page });
        current.entries.forEach(entry => found.set(entry.nodeId, entry));
        page = current.next;
      }
      setAccountEntries(found);
      setSelected(previous => new Map([...previous, ...found]));
      setMessage(`Selected all ${found.size} repositories available to this credential.`);
    });
    setSelectingAll(false);
  }
  return (
    <>
      <h1>Import repositories</h1>
      <section className="panel" aria-labelledby="discovery">
        <h2 id="discovery">Discover through a credential</h2>
        {!connections ? <p role="status">Loading credentials…</p> : connections.length === 0 ?
          <p><Link href="/connections">Connect a GitHub credential</Link> to get started.</p> : (
            <div className="form-stack">
              <p>These results show access observed through the selected credential. Unlock the <Link href="/vault">vault</Link> before discovery.</p>
              <label htmlFor="import-credential">Credential</label>
              <NativeSelect id="import-credential" value={credentialId} disabled={pending} onChange={(event) => {
                setCredentialId(event.target.value);
                setResult(undefined);
                setLookup([]);
                setSelected(new Map());
                setAccountEntries(undefined);
                setSelectingAll(false);
                setHistory([1]);
                setMessage("");
                setError("");
              }}>
                {connections.map(connection => <option key={connection.id} value={connection.id}>{connection.label} ({connection.resourceOwner})</option>)}
              </NativeSelect>
              <Button type="button" disabled={pending} onClick={() => discover([1])}>Discover repositories</Button>
              <PostForm className="form-stack" onSubmit={direct}>
                <label htmlFor="lookup">Repository name or GitHub URL</label>
                <Input id="lookup" name="lookup" placeholder="owner/repository" required maxLength={500} />
                <Button type="submit" disabled={pending}>Look up repository</Button>
              </PostForm>
            </div>
          )}
        {pending && <p role="status">Checking GitHub…</p>}
        {error && <Alert><AlertDescription>{error}</AlertDescription></Alert>}
      </section>
      {(result || lookup.length > 0) && (
        <Card className="import-preview" role="region" aria-labelledby="preview">
          <CardHeader><h2 id="preview">Repository preview</h2></CardHeader>
          <CardContent>
          {entries.length === 0 ? <p>No repositories were returned for this page.</p> : (
            <label className="inline-label">
              <input type="checkbox" aria-label="Select all repositories available to this credential" checked={allAccountSelected || selectingAll}
                disabled={pending || !credentialId} onChange={(event) => void toggleAccountSelection(event.target.checked)} />
              Select all repositories available to this credential
            </label>
          )}
          {entries.length === 0 ? null : (
            <ul className="record-list">
              {entries.map(entry => (
                <li key={entry.nodeId}>
                  <label className="inline-label">
                    <input type="checkbox" checked={selected.has(entry.nodeId)}
                      disabled={pending || (!selected.has(entry.nodeId) && selected.size >= 100)}
                      onChange={(event) => setSelected((previous) => {
                        const next = new Map(previous);
                        if (event.target.checked) next.set(entry.nodeId, entry);
                        else next.delete(entry.nodeId);
                        return next;
                      })} /> {entry.fullName}
                  </label>
                  <Badge variant="outline">{entry.visibility}</Badge>
                  {entry.archived && <Badge variant="outline">Archived</Badge>}
                  {entry.fork && <Badge variant="secondary">Forked</Badge>}
                  {entry.fork && entry.forkParent && <span className="table-tags">Forked from {entry.forkParent.fullName}</span>}
                  {(entry.imported || imported.has(entry.nodeId)) && <Badge variant="secondary">Already imported</Badge>}
                </li>
              ))}
            </ul>
          )}
          {result && <div className="inline-actions">
            <Button type="button" variant="outline" disabled={pending || history.length < 2}
              onClick={() => discover(history.slice(0, -1))}>Previous page</Button>
            <span>Page {history.at(-1)}</span>
            <Button type="button" variant="outline" disabled={pending || result.next === null}
              onClick={() => result.next !== null && discover([...history, result.next])}>Next page</Button>
          </div>}
          <div className="inline-actions import-actions">
            <p aria-live="polite">{selected.size} selected</p>
            <Button type="button" disabled={pending || selected.size === 0} onClick={save}>Import selected</Button>
            <Link href="/">Open catalogue</Link>
          </div>
          {message && <p role="status">{message}</p>}
          </CardContent>
        </Card>
      )}
    </>
  );
}
