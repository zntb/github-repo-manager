"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ConfirmDialog } from "../confirm-dialog";
import { SecretInput } from "../vault-controls";
import { useVaultActivity } from "../vault-session";
import { PostForm } from "../post-form";
import { useSaveOperation } from "../save-operation";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Connection, DisconnectPreview } from "@/lib/credentials";
import { syncFailureCause } from "@/lib/sync";
import { localApi } from "../client-http";
import { LocalTime } from "../local-time";

function accessSummary(connection: Connection) {
  const check = connection.accessCheck;
  if (!check) return "File access has not been checked.";
  switch (check.status) {
    case "read": return `File read confirmed for ${check.repository} (${check.file}).`;
    case "empty": return `File access unconfirmed. ${check.repository} is empty.`;
    case "no-file": return `File access unconfirmed. No suitable project file was found in ${check.repository}.`;
    case "no-sample": return "File access unconfirmed. No repository for this owner appeared on the first page.";
    case "failed": return `${check.repository ? `File access unconfirmed for ${check.repository}.` : "Access check failed."} ${syncFailureCause(check.code)}`;
  }
}

function impactText({ localOnly, shared }: DisconnectPreview) {
  const count = (n: number) => `${n} ${n === 1 ? "repository" : "repositories"}`;
  return `${count(localOnly)} will become local-only. ${count(shared)} will keep another linked credential. ` +
    "This removes the saved token from this app. All catalogue entries and notes are kept.";
}

type Notice = { rowId?: string; status: "success" | "error"; message: string; reviewToken?: boolean; checkResult?: boolean };

function CredentialNotice({ notice }: { notice: Notice }) {
  const failed = notice.status === "error";
  return (
    <Alert role={failed ? "alert" : "status"} variant={failed ? "destructive" : "default"}>
      <AlertDescription>
        <p>{notice.message}</p>
        {notice.reviewToken && <p>The old token may still work elsewhere.{" "}
          <a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener noreferrer">
            Review tokens on GitHub
          </a> and delete it if you no longer need it.</p>}
      </AlertDescription>
    </Alert>
  );
}

export default function ConnectionsPage() {
  const [connections, setConnections] = useState<Connection[]>();
  const [busy, setBusy] = useState<"connect" | "preview" | "replace" | "disconnect" | "check">();
  const [notice, setNotice] = useState<Notice>();
  const connectForm = useRef<HTMLFormElement>(null);
  const listRequest = useRef<AbortController>(null);

  function loadConnections(failure: string) {
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    void localApi<Connection[]>("/api/credentials", undefined, request.signal).then(rows => {
      if (!request.signal.aborted) setConnections(rows);
    }).catch(() => {
      if (!request.signal.aborted) setNotice({ status: "error", message: failure });
    });
  }

  const operation = useSaveOperation("credential", (outcome, error) => {
    if (outcome === "not-saved") {
      setNotice({ status: "error", message: `${error ?? "No saved credential was found."} Check the list and re-enter the token to try again.` });
      return;
    }
    connectForm.current?.reset();
    const message = outcome === "saved" ? "Credential saved. Confirmed after checking the catalogue." :
      "The credential was saved and has since been disconnected.";
    setNotice({ status: "success", message });
    loadConnections(`${message} Reload to refresh the list.`);
  });
  const pending = Boolean(busy) || operation.blocked;
  const [replacing, setReplacing] = useState<string>();
  useVaultActivity(Boolean(replacing));
  const [disconnecting, setDisconnecting] = useState<{ connection: Connection; preview: DisconnectPreview }>();
  const [checking, setChecking] = useState<string>();
  const focusAfter = useRef<string | null>(null);

  useEffect(() => {
    if (pending || focusAfter.current === null) return;
    (document.getElementById(`check-${focusAfter.current}`) ?? document.getElementById("saved-credentials"))?.focus();
    focusAfter.current = null;
  }, [connections, pending]);

  useEffect(() => {
    loadConnections("The saved credentials could not be loaded.");
    return () => listRequest.current?.abort();
  }, []);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const token = form.elements.namedItem("token");
    if (token instanceof HTMLInputElement) token.value = "";
    setBusy("connect");
    setNotice(undefined);
    try {
      const saved = await operation.create<Connection[]>("/api/credentials", fields);
      if (!saved) return;
      listRequest.current?.abort();
      setConnections(saved);
      form.reset();
    } catch (error) {
      setNotice({ status: "error", message: error instanceof Error ? error.message : "The credential could not be saved." });
    } finally {
      setBusy(undefined);
    }
  }

  async function previewDisconnect(connection: Connection) {
    setBusy("preview");
    setNotice(undefined);
    try {
      const preview = await localApi<DisconnectPreview>("/api/credentials", {
        action: "previewDisconnect", credentialId: connection.id,
      });
      setDisconnecting({ connection, preview });
    } catch (error) {
      setNotice({ rowId: connection.id, status: "error", message: error instanceof Error ? error.message : "Could not load the disconnect preview." });
    } finally { setBusy(undefined); }
  }

  async function manage(connection: Connection, fields: { action: "replace"; token: FormDataEntryValue | null }
    | { action: "disconnect"; version: string } | { action: "check" }) {
    setBusy(fields.action);
    setNotice(undefined);
    const replace = fields.action === "replace";
    const check = fields.action === "check";
    if (check) {
      setChecking(connection.id);
      focusAfter.current = connection.id;
    }
    const rowId = replace || check ? connection.id : undefined;
    try {
      const updated = await localApi<Connection[]>("/api/credentials", { ...fields, credentialId: connection.id });
      listRequest.current?.abort();
      setConnections(updated);
      if (check) {
        const checked = updated.find(row => row.id === connection.id);
        if (!checked) throw new Error("The credential is no longer available.");
        const failed = checked.accessCheck?.status === "failed";
        setNotice({ rowId, status: failed ? "error" : "success", message: accessSummary(checked), checkResult: true });
        return;
      }
      setReplacing(undefined);
      if (!replace) {
        const index = connections?.findIndex(row => row.id === connection.id) ?? -1;
        focusAfter.current = updated[index]?.id ?? "";
      }
      setNotice({
        rowId, status: "success", reviewToken: true,
        message: replace ? "Token replaced successfully." : `${connection.label} disconnected locally.`,
      });
    } catch (error) {
      const failure = check ? "Access check failed." : replace ? "Token replacement failed." : `Could not disconnect ${connection.label} locally.`;
      setNotice({ rowId, status: "error", message: error instanceof Error ? `${failure} ${error.message}` : failure });
    } finally { setChecking(undefined); setBusy(undefined); }
  }

  return (
    <>
      <h1>GitHub connections</h1>
      <section className="panel" aria-labelledby="saved-credentials">
        <h2 id="saved-credentials" tabIndex={-1}>Saved credentials</h2>
        <p className="mb-3 text-sm text-muted-foreground">Unlock the <Link href="/vault">vault</Link> to check access.
          A check lists repositories and tries one small project file in one repository. Other repositories may have different permissions.</p>
        {notice && !notice.rowId && <CredentialNotice notice={notice} />}
        {!connections ? !notice && <p role="status">Loading credentials…</p> : connections.length === 0 ? <p>No credentials saved.</p> : (
          <ul className="record-list">
            {connections.map((connection) => (
              <li key={connection.id}>
                <div className="grid min-w-0 flex-1 basis-72 gap-1">
                  <strong>{connection.label}</strong>
                  <span>@{connection.login} · {connection.resourceOwner} ({connection.ownerKind})</span>
                  <span>Last checked <LocalTime value={connection.validatedAt} /></span>
                  <span>{connection.validation === "empty" ? "Repository listing succeeded but returned no repositories."
                    : connection.validation === "observed" ? "Repository listing succeeded." : "Repository listing unconfirmed."}</span>
                  {(!notice?.checkResult || notice.rowId !== connection.id) && <span>{accessSummary(connection)}</span>}
                  {connection.rateLimitedUntil && <span>Rate limit reset <LocalTime value={connection.rateLimitedUntil} /></span>}
                </div>
                <Button id={`check-${connection.id}`} type="button" variant="outline" disabled={pending}
                  onClick={() => void manage(connection, { action: "check" })}>
                  {checking === connection.id ? "Checking access…" : "Check access"}
                </Button>
                <Button type="button" variant="outline" disabled={pending}
                  onClick={() => { setNotice(undefined); setReplacing(connection.id); }}>Replace token</Button>
                <Button type="button" variant="outline" disabled={pending}
                  onClick={() => void previewDisconnect(connection)}>Disconnect locally</Button>
                {replacing === connection.id && <PostForm className="inline-actions" autoComplete="off" onSubmit={(event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const token = new FormData(form).get("token");
                  form.reset();
                  void manage(connection, { action: "replace", token });
                }}>
                  <label>Replacement token <SecretInput name="token" maxLength={500} required /></label>
                  <Button type="submit" disabled={pending}>Save replacement</Button>
                  <Button type="button" variant="outline" disabled={pending}
                    onClick={() => { setNotice(undefined); setReplacing(undefined); }}>Cancel</Button>
                </PostForm>}
                {notice?.rowId === connection.id && <CredentialNotice notice={notice} />}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel" aria-labelledby="add-credential">
        <h2 id="add-credential">Add a credential</h2>
        <p>Unlock the <Link href="/vault">vault</Link> before you connect. Create a fine-grained personal access token with Metadata read and Contents read.</p>
        <p>Select the repositories the token needs. Organizations may require approval before a token can read private repositories. Add separate tokens for other resource owners or repository selections.</p>
        <PostForm ref={connectForm} className="form-stack" autoComplete="off" busy={busy === "connect" || operation.blocked} onSubmit={connect}>
          <label htmlFor="credential-label">Credential label</label>
          <Input id="credential-label" name="label" required maxLength={100} />
          <label htmlFor="owner-kind">Scope type</label>
          <NativeSelect id="owner-kind" name="ownerKind">
            <option value="personal">Personal account</option>
            <option value="organization">Organization</option>
          </NativeSelect>
          <label htmlFor="resource-owner">Resource owner</label>
          <Input id="resource-owner" name="resourceOwner" required maxLength={100} />
          <label htmlFor="github-token">Fine-grained GitHub token</label>
          <SecretInput id="github-token" name="token" required maxLength={500} />
          <Button type="submit" disabled={pending}>{busy === "connect" ? "Checking credential…" : "Connect credential"}</Button>
        </PostForm>
        {operation.feedback}
      </section>
      <ConfirmDialog open={Boolean(disconnecting)} destructive confirmLabel="Disconnect locally"
        onOpenChange={(open) => { if (!open) setDisconnecting(undefined); }}
        title={`Disconnect ${disconnecting?.connection.label ?? "this credential"}?`}
        description={disconnecting ? impactText(disconnecting.preview) : ""}
        onConfirm={() => {
          if (disconnecting) void manage(disconnecting.connection, { action: "disconnect", version: disconnecting.preview.version });
        }} />
    </>
  );
}
