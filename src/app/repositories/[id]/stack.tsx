"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PostForm } from "../../post-form";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { effectiveStack, stackTags, type Detection, type Overrides } from "@/lib/stack";
import { localApi } from "../../client-http";

export function RepositoryStack({ repositoryId, detected, overrides, stale, lastScan }: {
  repositoryId: string;
  detected?: Detection;
  overrides?: Overrides;
  stale: boolean;
  lastScan?: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const effective = effectiveStack(detected, overrides);

  async function save(fields: Record<string, unknown>) {
    setPending(true);
    setMessage("");
    try { await localApi("/api/stack", { repositoryId, ...fields }); router.refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "The stack change could not be saved."); }
    finally { setPending(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await save({ action: "save", ...Object.fromEntries(new FormData(event.currentTarget)) });
  }

  return <>
    <section className="panel" aria-labelledby="stack-heading">
      <h2 id="stack-heading">Stack</h2>
      <dl className="facts">
        <div><dt>Primary stack</dt><dd>{effective.primary}</dd></div>
        <div><dt>Technology tags</dt><dd>{effective.tags.join(", ") || "No tags"}</dd></div>
        <div><dt>Detected stack</dt><dd>{detected?.primary ?? "Unclassified"}</dd></div>
        <div><dt>Detection status</dt><dd>{!detected ? "Not scanned" :
          `${detected.status === "empty" ? "Empty repository" : detected.status === "partial" ? "Partial scan" : "Complete scan"}${stale ? " · stale evidence" : ""}`}</dd></div>
      </dl>
      {detected?.sourceSha && <p>Evidence commit <code>{detected.sourceSha}</code></p>}
      {lastScan && <p>{lastScan}</p>}
      {detected && detected.evidence.length > 0 && <ul>
        {detected.evidence.map(({ path, signal, tag }) => (
          <li key={JSON.stringify([path, signal, tag])}><code>{path}</code> {signal} ({tag})</li>
        ))}
      </ul>}
    </section>
    <section className="panel" aria-labelledby="manual-heading">
      <h2 id="manual-heading">Manual overrides</h2>
      <PostForm className="form-stack" onSubmit={submit}
        key={`${formKey}:${JSON.stringify(overrides)}`}>
        <label>Primary override <NativeSelect name="primary" defaultValue={overrides?.primary ?? ""}>
          <option value="">Use detection</option><option>Unclassified</option>
          {stackTags.map(tag => <option key={tag}>{tag}</option>)}
        </NativeSelect></label>
        <label>Tags to add <Input name="additions" maxLength={1024} defaultValue={overrides?.additions.join(", ")} /></label>
        <label>Tags to suppress <Input name="suppressions" maxLength={1024} defaultValue={overrides?.suppressions.join(", ")} /></label>
        <p>Separate tags with commas. Supported tags are {stackTags.join(", ")}.</p>
        <div className="inline-actions"><Button type="submit" disabled={pending}>Save overrides</Button>
          <Button type="button" variant="outline" disabled={pending || !overrides} onClick={async () => {
            await save({ action: "reset" });
            setFormKey(key => key + 1);
          }}>Reset to detection</Button></div>
      </PostForm>
      {message && <Alert><AlertDescription>{message}</AlertDescription></Alert>}
    </section>
  </>;
}
