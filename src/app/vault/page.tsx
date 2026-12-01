"use client";

import { PostForm } from "../post-form";
import { useEffect, useState, type FormEvent } from "react";
import { localApi, vaultChannelName } from "../client-http";

interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  expires?: number;
}

export default function VaultPage() {
  const [status, setStatus] = useState<VaultStatus>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const next = await localApi<VaultStatus>("/api/vault");
        if (active) setStatus(next);
      } catch {
        if (active) setMessage("The vault status is unavailable.");
      }
    }
    void refresh();
    const interval = window.setInterval(refresh, 3000);
    return () => { active = false; window.clearInterval(interval); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!status || pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const { exists, unlocked } = status;
    setPending(true);
    setMessage("");
    try {
      const next = await localApi<VaultStatus>("/api/vault", {
        action: unlocked ? "lock" : exists ? "unlock" : "create",
        passphrase: data.get("passphrase"),
      });
      form.reset();
      setStatus(next);
      if (unlocked) {
        const channel = new BroadcastChannel(vaultChannelName);
        channel.postMessage("locked");
        channel.close();
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The vault operation failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <h1>Vault</h1>
      <section className="panel" aria-labelledby="vault-status">
        <h2 id="vault-status" aria-live="polite">
          {!status ? "Checking vault" : status.unlocked ? "Vault unlocked" : status.exists ? "Vault locked" : "Set up your vault"}
        </h2>
        {status && (
          <PostForm onSubmit={submit} className="form-stack">
            {!status.unlocked && (
              <>
                <p>{status.exists ? "Unlock the vault to connect to GitHub or access saved secrets." :
                  "Choose a passphrase of at least 12 characters. You’ll need it to access GitHub credentials and saved secrets."}</p>
                <label htmlFor="passphrase">Passphrase</label>
                <input id="passphrase" name="passphrase" type="password" autoComplete={status.exists ? "current-password" : "new-password"}
                  required minLength={status.exists ? undefined : 12} maxLength={1024} />
              </>
            )}
            {message && <p role="alert">{message}</p>}
            <button type="submit" disabled={pending}>
              {status.unlocked ? "Lock vault" : status.exists ? "Unlock vault" : "Create vault"}
            </button>
          </PostForm>
        )}
        {!status && message && <p role="alert">{message}</p>}
      </section>
    </>
  );
}
