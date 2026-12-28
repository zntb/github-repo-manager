"use client";

import { LockKeyhole, LockKeyholeOpen, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PostForm } from "./post-form";
import { useVault, useVaultActivity } from "./vault-session";

export function SecretInput(props: ComponentProps<typeof Input>) {
  const { status, generation } = useVault();
  return <SecretField key={generation + "-" + Boolean(status?.unlocked)} {...props} />;
}

function SecretField(props: ComponentProps<typeof Input>) {
  const input = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState(false);
  useVaultActivity(filled);
  useEffect(() => {
    const form = input.current?.form;
    const clear = () => setFilled(false);
    form?.addEventListener("reset", clear);
    form?.addEventListener("submit", clear);
    return () => {
      form?.removeEventListener("reset", clear);
      form?.removeEventListener("submit", clear);
    };
  }, []);
  return <Input {...props} ref={input} type="password" autoComplete="off"
    onChange={event => setFilled(Boolean(event.currentTarget.value))} />;
}

export function UnlockVaultLink() {
  const { status, showUnlock } = useVault();
  if (status?.unlocked) return null;
  return <Link href="/vault" onNavigate={event => {
    if (status?.exists && !status.unlocked) {
      event.preventDefault();
      showUnlock(true);
    }
  }}>Unlock vault</Link>;
}

function UnlockDialog() {
  const { showUnlock, pending, update } = useVault();
  const [error, setError] = useState("");
  return <AlertDialog open onOpenChange={showUnlock}>
    <AlertDialogContent>
      <AlertDialogTitle>Unlock vault</AlertDialogTitle>
      <AlertDialogDescription>Enter your passphrase to continue on this page.</AlertDialogDescription>
      <PostForm autoComplete="off" className="form-stack" busy={pending} onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const passphrase = new FormData(form).get("passphrase");
        form.reset();
        setError("");
        try { await update("unlock", { passphrase }); }
        catch (error) { setError(error instanceof Error ? error.message : "Could not unlock the vault."); }
      }}>
        <label>Passphrase <Input name="passphrase" type="password" autoComplete="off" required maxLength={1024} /></label>
        {error && <p role="alert">{error}</p>}
        <div className="inline-actions">
          <Button type="submit">Unlock vault</Button>
          <Button type="button" variant="outline" onClick={() => showUnlock(false)}>Cancel</Button>
        </div>
      </PostForm>
    </AlertDialogContent>
  </AlertDialog>;
}

function ExpiryWarning() {
  const { active } = useVault();
  const [phase, setPhase] = useState<"waiting" | "visible" | "done">("waiting");
  // Keep the same alert through status checks and consume it once per final minute.
  if (active && phase === "waiting") setPhase("visible");
  if (!active && phase === "visible") setPhase("done");
  if (phase !== "visible") return null;
  return <div role="alert" className="vault-warning">
    <button type="button" aria-label="Dismiss vault warning" onClick={() => setPhase("done")}><X size={16} /></button>
    <strong>Vault locks in less than a minute.</strong>
    {active === "bulk" ? "You can resume a paused bulk sync after unlocking." :
      active === "sync" ? "If sync stops, unlock the vault and retry." : "Save your edits now. Locking clears unsaved secrets."}
  </div>;
}

function Countdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <>
    <span>Unlocked · {seconds > 60 ? Math.ceil(seconds / 60) + " min" : seconds + " s"}</span>
    {seconds > 0 && seconds <= 60 && <ExpiryWarning />}
  </>;
}

function LockButton() {
  const { pending, update } = useVault();
  const [failed, setFailed] = useState(false);
  return <>
    <button type="button" disabled={pending} onClick={async () => {
      setFailed(false);
      try { await update("lock"); }
      catch { setFailed(true); }
    }}>Lock now</button>
    {failed && <span role="alert">Could not confirm lock. Try again.</span>}
  </>;
}

export function VaultControls() {
  const path = usePathname();
  const { status, unavailable, unlocking, showUnlock } = useVault();
  const Icon = status?.unlocked ? LockKeyholeOpen : LockKeyhole;
  return <div className="vault-controls" role="group" aria-label="Vault status">
    <Icon aria-hidden="true" size={16} />
    {status?.deadline ? <Countdown deadline={status.deadline} /> :
      unavailable ? "Status unavailable" : !status ? "Checking…" : status.exists ? "Locked" : "Not set up"}
    {status?.unlocked && <LockButton />}
    {status?.exists && !status.unlocked && path !== "/vault" &&
      <button type="button" onClick={() => showUnlock(true)}>Unlock</button>}
    {unlocking && <UnlockDialog />}
  </div>;
}
