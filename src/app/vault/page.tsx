"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PostForm } from "../post-form";
import { useState, type FormEvent } from "react";
import { useVault } from "../vault-session";
import { SecretInput } from "../vault-controls";

export default function VaultPage() {
  const { status, pending, update, unavailable } = useVault();
  const [message, setMessage] = useState("");
  const [changed, setChanged] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!status || pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    form.reset();
    const { exists, unlocked } = status;
    setMessage("");
    setChanged(false);
    try {
      await update(unlocked ? "lock" : exists ? "unlock" : "create", { passphrase: data.get("passphrase") });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The vault operation failed.");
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
    try {
      await update("change", { passphrase: data.get("passphrase"), nextPassphrase: data.get("nextPassphrase") });
      setChanged(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The passphrase could not be changed.");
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
        {unavailable && <p role="alert">The vault status is unavailable.</p>}
        {message && <Alert><AlertDescription>{message}</AlertDescription></Alert>}
        {changed && status?.unlocked && <p role="status">Passphrase changed. Other unlock sessions were closed.</p>}
      </section>
      {status?.unlocked && <section className="panel" aria-labelledby="change-passphrase">
        <h2 id="change-passphrase">Change passphrase</h2>
        <PostForm className="form-stack" autoComplete="off" onSubmit={rotate}>
          <label>Current passphrase <SecretInput name="passphrase" maxLength={1024} required /></label>
          <label>New passphrase <SecretInput name="nextPassphrase" minLength={12} maxLength={1024} required /></label>
          <label>Confirm new passphrase <SecretInput name="confirmation" minLength={12} maxLength={1024} required /></label>
          <Button type="submit" disabled={pending}>Save new passphrase</Button>
        </PostForm>
      </section>}
    </>
  );
}
