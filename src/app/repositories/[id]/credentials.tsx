"use client";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { localApi } from "../../client-http";
import { PostForm } from "../../post-form";

type Link = { id: string; label: string; login: string; preferred: boolean; access: string };

export function RepositoryCredentials({ repositoryId, links }: { repositoryId: string; links: Link[] }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const credentialId = new FormData(event.currentTarget).get("preferred");
    setPending(true);
    setError("");
    setMessage("");
    try {
      await localApi("/api/preferred-credential", { repositoryId, credentialId });
      setMessage("Preferred credential saved.");
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "The preference could not be saved."); }
    finally { setPending(false); }
  }

  return <section id="repository-credentials" className="panel" aria-label="Repository credentials">
    <h2>Repository credentials</h2>
    {!links.length ? <p>This repository is available locally.</p> : <>
      <ul className="record-list">
        {links.map(link => <li key={link.id}><strong>{link.label}</strong><span>{link.login}</span>
          <span>{link.access === "available" ? "Access observed" : "Access unconfirmed"}</span>
          {link.preferred && <span>Preferred</span>}</li>)}
      </ul>
      <PostForm className="flex items-end gap-2" onSubmit={save}>
        <label>Preferred credential <NativeSelect name="preferred" defaultValue={links.find(link => link.preferred)?.id ?? ""}>
          <option value="">Last successful credential</option>
          {links.map(link => <option value={link.id} key={link.id}>{link.label} ({link.login})</option>)}
        </NativeSelect></label>
        <Button type="submit" disabled={pending}>Save preference</Button>
      </PostForm>
    </>}
    {message && <p role="status">{message}</p>}
    {error && <Alert><AlertDescription>{error}</AlertDescription></Alert>}
  </section>;
}
