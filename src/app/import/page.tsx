"use client";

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
      const entries = [...selected.values()].map(({ nodeId, fullName }) => ({ nodeId, fullName }));
      const result = await localApi<ImportResult>("/api/import", { action: "import", credentialId, entries });
      const next = new Map(selected);
      for (const nodeId of result.saved) next.delete(nodeId);
      setSelected(next);
      setImported((previous) => new Set([...previous, ...result.saved]));
      setMessage(`${result.saved.length} selected ${result.saved.length === 1 ? "repository saved" : "repositories saved"}.`);
      if (result.errors.length) setError(result.errors.map(({ nodeId, message }) =>
        `${selected.get(nodeId)?.fullName ?? "Repository"}: ${message}`).join(" "));
    });
  }

  const entries = [...new Map([...(result?.entries ?? []), ...lookup].map(entry => [entry.nodeId, entry])).values()];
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
              <select id="import-credential" value={credentialId} disabled={pending} onChange={(event) => {
                setCredentialId(event.target.value);
                setResult(undefined);
                setLookup([]);
                setSelected(new Map());
                setHistory([1]);
                setMessage("");
                setError("");
              }}>
                {connections.map(connection => <option key={connection.id} value={connection.id}>{connection.label} ({connection.resourceOwner})</option>)}
              </select>
              <button type="button" disabled={pending} onClick={() => discover([1])}>Discover repositories</button>
              <PostForm className="form-stack" onSubmit={direct}>
                <label htmlFor="lookup">Repository name or GitHub URL</label>
                <input id="lookup" name="lookup" placeholder="owner/repository" required maxLength={500} />
                <button disabled={pending}>Look up repository</button>
              </PostForm>
            </div>
          )}
        {pending && <p role="status">Checking GitHub…</p>}
        {error && <p role="alert">{error}</p>}
      </section>
      {(result || lookup.length > 0) && (
        <section className="panel" aria-labelledby="preview">
          <h2 id="preview">Repository preview</h2>
          {entries.length === 0 ? <p>No repositories were returned for this page.</p> : (
            <ul className="record-list">
              {entries.map(entry => (
                <li key={entry.nodeId}>
                  <label>
                    <input type="checkbox" checked={selected.has(entry.nodeId)}
                      disabled={pending || (!selected.has(entry.nodeId) && selected.size >= 100)}
                      onChange={(event) => setSelected((previous) => {
                        const next = new Map(previous);
                        if (event.target.checked) next.set(entry.nodeId, entry);
                        else next.delete(entry.nodeId);
                        return next;
                      })} /> {entry.fullName}
                  </label>
                  <span>{entry.visibility} · {entry.owner}</span>
                  {(entry.imported || imported.has(entry.nodeId)) && <span>Already imported</span>}
                </li>
              ))}
            </ul>
          )}
          {result && <div className="inline-actions">
            <button type="button" disabled={pending || history.length < 2}
              onClick={() => discover(history.slice(0, -1))}>Previous page</button>
            <span>Page {history.at(-1)}</span>
            <button type="button" disabled={pending || result.next === null}
              onClick={() => result.next !== null && discover([...history, result.next])}>Next page</button>
          </div>}
          <div className="inline-actions">
            <p aria-live="polite">{selected.size} selected</p>
            <button type="button" disabled={pending || selected.size === 0} onClick={save}>Import selected</button>
            <Link href="/">Open catalogue</Link>
          </div>
          {message && <p role="status">{message}</p>}
        </section>
      )}
    </>
  );
}
