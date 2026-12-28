"use client";

import { useEffect, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { localApi } from "../client-http";

export function DiagnosticPanel() {
  const [summary, setSummary] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const preview = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (summary) preview.current?.focus();
  }, [summary]);

  async function load() {
    if (pending) return;
    setPending(true);
    setError("");
    setCopied(false);
    setSummary("");
    try {
      const result = await localApi<{ summary: string }>("/api/health?view=diagnostics", undefined, AbortSignal.timeout(10_000));
      if (typeof result.summary !== "string" || !result.summary.trim()) throw new Error();
      setSummary(result.summary);
    } catch {
      setError("Could not load the diagnostic summary. Check the local server and try again.");
    } finally { setPending(false); }
  }

  async function copy() {
    if (pending) return;
    setPending(true);
    setError("");
    setCopied(false);
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
    } catch {
      preview.current?.focus();
      preview.current?.select();
      setError("Clipboard access failed. Copy the selected preview manually.");
    } finally { setPending(false); }
  }

  return <section className="panel" aria-labelledby="diagnostic-heading">
    <h2 id="diagnostic-heading">Private diagnostic summary</h2>
    <p>Review the app version, platform, migrations, backup age, error codes and catalogue totals before sharing.
      Nothing is sent automatically.</p>
    {summary && <>
      <Textarea ref={preview} aria-label="Diagnostic preview" readOnly value={summary}
        className="my-3 resize-none bg-muted p-3 font-mono text-sm leading-6" rows={summary.split("\n").length} />
      <p className="text-sm text-muted-foreground">Backup age uses the newest available verified copy.
        Error codes cover startup checks and sync results from the last seven days.</p>
    </>}
    <div className="inline-actions">
      {summary && <Button type="button" aria-disabled={pending} onClick={copy}>
        <Copy aria-hidden="true" size={16} />Copy diagnostic summary
      </Button>}
      <Button type="button" variant="outline" aria-disabled={pending} onClick={load}>
        {summary ? "Refresh preview" : pending ? "Loading preview…" : "Preview diagnostic summary"}
      </Button>
    </div>
    {copied && <p role="status">Diagnostic summary copied.</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}
