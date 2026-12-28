"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ConfirmDialog } from "../confirm-dialog";
import { PostForm } from "../post-form";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { localApi } from "../client-http";

export interface Connection {
  id: string;
  label: string;
  login: string;
  ownerKind: "personal" | "organization";
  resourceOwner: string;
  validation: string;
}

type Notice = { rowId?: string; status: "success" | "error"; message: string };

function CredentialNotice({ notice }: { notice: Notice }) {
  const failed = notice.status === "error";
  return (
    <Alert role={failed ? "alert" : "status"} variant={failed ? "destructive" : "default"}>
      <AlertDescription>{notice.message}</AlertDescription>
    </Alert>
  );
}

export default function ConnectionsPage() {
  const [connections, setConnections] = useState<Connection[]>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [replacing, setReplacing] = useState<string>();
  const [disconnecting, setDisconnecting] = useState<Connection>();

  useEffect(() => {
    localApi<Connection[]>("/api/credentials").then(setConnections)
      .catch(() => setNotice({ status: "error", message: "The saved credentials could not be loaded." }));
  }, []);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const token = form.elements.namedItem("token");
    if (token instanceof HTMLInputElement) token.value = "";
    setPending(true);
    setNotice(undefined);
    try {
      setConnections(await localApi<Connection[]>("/api/credentials", fields));
      form.reset();
    } catch (error) {
      setNotice({ status: "error", message: error instanceof Error ? error.message : "The credential could not be saved." });
    } finally {
      setPending(false);
    }
  }

  async function manage(connection: Connection, fields: { action: "replace"; token: FormDataEntryValue | null } | { action: "disconnect" }) {
    setPending(true);
    setNotice(undefined);
    const replace = fields.action === "replace";
    const rowId = replace ? connection.id : undefined;
    try {
      setConnections(await localApi<Connection[]>("/api/credentials", { ...fields, credentialId: connection.id }));
      setReplacing(undefined);
      setNotice({
        rowId, status: "success",
        message: replace ? "Token replaced successfully." : `${connection.label} disconnected locally.`,
      });
    } catch (error) {
      const failure = replace ? "Token replacement failed." : `Could not disconnect ${connection.label} locally.`;
      setNotice({ rowId, status: "error", message: error instanceof Error ? `${failure} ${error.message}` : failure });
    } finally { setPending(false); }
  }

  return (
    <>
      <h1>GitHub connections</h1>
      <section className="panel" aria-labelledby="saved-credentials">
        <h2 id="saved-credentials">Saved credentials</h2>
        {notice && !notice.rowId && <CredentialNotice notice={notice} />}
        {!connections ? <p role="status">Loading credentials…</p> : connections.length === 0 ? <p>No credentials saved.</p> : (
          <ul className="record-list">
            {connections.map((connection) => (
              <li key={connection.id}>
                <strong>{connection.label}</strong>
                <span>{connection.login} · {connection.resourceOwner} ({connection.ownerKind})</span>
                <span>{connection.validation === "empty" ? "No repositories returned during validation" : "Discovery access observed"}</span>
                <Button type="button" variant="outline" disabled={pending}
                  onClick={() => { setNotice(undefined); setReplacing(connection.id); }}>Replace token</Button>
                <Button type="button" variant="outline" disabled={pending}
                  onClick={() => { setNotice(undefined); setDisconnecting(connection); }}>Disconnect locally</Button>
                {replacing === connection.id && <PostForm className="inline-actions" autoComplete="off" onSubmit={(event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const token = new FormData(form).get("token");
                  form.reset();
                  void manage(connection, { action: "replace", token });
                }}>
                  <label>Replacement token <Input name="token" type="password" autoComplete="off" maxLength={500} required /></label>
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
        <PostForm className="form-stack" autoComplete="off" onSubmit={connect}>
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
          <Input id="github-token" name="token" autoComplete="off" type="password" required maxLength={500} />
          <Button type="submit" disabled={pending}>{pending ? "Checking credential…" : "Connect credential"}</Button>
        </PostForm>
      </section>
      <ConfirmDialog open={Boolean(disconnecting)} destructive confirmLabel="Disconnect locally"
        onOpenChange={(open) => { if (!open) setDisconnecting(undefined); }}
        title={`Disconnect ${disconnecting?.label ?? "this credential"}?`}
        description="The local token is removed. Existing catalogue entries are kept."
        onConfirm={() => {
          if (disconnecting) void manage(disconnecting, { action: "disconnect" });
        }} />
    </>
  );
}
