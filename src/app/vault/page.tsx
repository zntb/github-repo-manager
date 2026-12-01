"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PostForm } from "../post-form";
import { useEffect, useState, type FormEvent } from "react";
import { localApi, vaultChannelName } from "../client-http";

interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  expires?: number;
}

function announceLock() {
  const channel = new BroadcastChannel(vaultChannelName);
  channel.postMessage("locked");
  channel.close();
}

export default function VaultPage() {
  const [status, setStatus] = useState<VaultStatus>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [changed, setChanged] = useState(false);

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
    form.reset();
    const { exists, unlocked } = status;
    setPending(true);
    setMessage("");
    setChanged(false);
    try {
      const next = await localApi<VaultStatus>("/api/vault", {
        action: unlocked ? "lock" : exists ? "unlock" : "create",
        passphrase: data.get("passphrase"),
      });
      setStatus(next);
      if (unlocked) announceLock();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The vault operation failed.");
    } finally {
      setPending(false);
    }
  }

  async function rotate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    form.reset();
    setMessage("");
    setChanged(false);
    if (data.get("nextPassphrase") !== data.get("confirmation")) {
      setMessage("The new passphrases do not match.");
      return;
    }
    setPending(true);
    try {
      const next = await localApi<VaultStatus>("/api/vault", {
        action: "change", passphrase: data.get("passphrase"), nextPassphrase: data.get("nextPassphrase"),
      });
      setStatus(next);
      setChanged(true);
      announceLock();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The passphrase could not be changed.");
    } finally { setPending(false); }
  }

  return (
    <>
      <h1>Vault</h1>
      <section className="panel" aria-labelledby="vault-status">
        <h2 id="vault-status" aria-live="polite">
          {!status ? "Checking vault" : status.unlocked ? "Vault unlocked" : status.exists ? "Vault locked" : "Set up your vault"}
        </h2>
        {status && (
          <PostForm onSubmit={submit} className="form-stack" autoComplete="off">
            {!status.unlocked && (
              <>
                <p>{status.exists ? "Unlock the vault to connect to GitHub or access saved secrets." :
                  "Choose a passphrase of at least 12 characters. You’ll need it to access GitHub credentials and saved secrets."}</p>
                <label htmlFor="passphrase">Passphrase</label>
                <Input id="passphrase" name="passphrase" type="password" autoComplete="off"
                  required minLength={status.exists ? undefined : 12} maxLength={1024} />
              </>
            )}
            <Button type="submit" disabled={pending}>
              {status.unlocked ? "Lock vault" : status.exists ? "Unlock vault" : "Create vault"}
            </Button>
          </PostForm>
        )}
        {message && <Alert><AlertDescription>{message}</AlertDescription></Alert>}
        {changed && <p role="status">Passphrase changed. Other unlock sessions were closed.</p>}
      </section>
      {status?.unlocked && <section className="panel" aria-labelledby="change-passphrase">
        <h2 id="change-passphrase">Change passphrase</h2>
        <PostForm className="form-stack" autoComplete="off" onSubmit={rotate}>
          <label>Current passphrase <Input type="password" name="passphrase" autoComplete="off" maxLength={1024} required /></label>
          <label>New passphrase <Input type="password" name="nextPassphrase" autoComplete="off" minLength={12} maxLength={1024} required /></label>
          <label>Confirm new passphrase <Input type="password" name="confirmation" autoComplete="off" minLength={12} maxLength={1024} required /></label>
          <Button type="submit" disabled={pending}>Save new passphrase</Button>
        </PostForm>
      </section>}
    </>
  );
}
