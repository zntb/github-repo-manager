"use client";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { localApi } from "../../client-http";
import { PostForm } from "../../post-form";

type LinkedCredential = {
  id: string; label: string; login: string; resourceOwner: string; preferred: boolean; access: string;
};

export function RepositoryCredentials({ repositoryId, links, accessReviewUrl }: {
  repositoryId: string; links: LinkedCredential[]; accessReviewUrl?: string;
}) {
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

  return <section id="repository-credentials" className="panel scroll-mt-4" aria-labelledby="repository-credentials-heading" tabIndex={-1}>
    <h2 id="repository-credentials-heading">Repository credentials</h2>
    {links.length > 0 && accessReviewUrl && <Alert role="note">
      <AlertTitle>Review GitHub access</AlertTitle>
      <AlertDescription>
        <p>GitHub’s response leaves the repository’s availability unclear. Verify the repository on GitHub,
          then check the linked credential’s resource owner,
          repository selection, and any required organization approval.</p>
        <div className="inline-actions">
          <a href={accessReviewUrl} target="_blank" rel="noopener noreferrer">Open repository on GitHub</a>
          <Link href="/connections">Manage connections</Link>
        </div>
      </AlertDescription>
    </Alert>}
    {!links.length ? <p>This repository is available locally.</p> : <>
      <ul className="record-list">
        {links.map(link => <li key={link.id}><strong>{link.label}</strong><span>{link.login}</span>
          <span>Resource owner {link.resourceOwner}</span>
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
