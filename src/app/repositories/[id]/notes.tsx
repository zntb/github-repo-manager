"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DraftForm } from "../../draft-form";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Note } from "@/lib/notes";
import { localApi } from "../../client-http";

export function RepositoryNotes({ repositoryId, notes }: { repositoryId: string; notes: Note[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Note | "new">();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function mutate(fields: Record<string, unknown>) {
    setPending(true);
    setMessage("");
    try {
      await localApi("/api/repositories", { ...fields, repositoryId });
      setEditing(undefined);
      router.refresh();
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The note could not be saved.");
      return false;
    } finally { setPending(false); }
  }

  return (
    <section className="panel" aria-labelledby="notes-heading">
      <div className="section-heading">
        <h2 id="notes-heading">Notes</h2>
        <Button type="button" disabled={pending || Boolean(editing)} onClick={() => setEditing("new")}>Add note</Button>
      </div>
      {editing && <DraftForm className="form-stack note-form" key={editing === "new" ? "new" : editing.id}
        initial={{ title: editing === "new" ? "" : editing.title, body: editing === "new" ? "" : editing.body }}
        save={fields => mutate({ action: "saveNote", ...fields, noteId: editing === "new" ? undefined : editing.id })}
        onCancel={() => setEditing(undefined)}>
        <label htmlFor="note-title">Note title</label>
        <Input id="note-title" name="title" defaultValue={editing === "new" ? "" : editing.title} maxLength={160} required />
        <label htmlFor="note-body">Note body</label>
        <Textarea id="note-body" name="body" defaultValue={editing === "new" ? "" : editing.body} rows={6} maxLength={65_536} />
        <div className="inline-actions"><Button type="submit" disabled={pending}>Save note</Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => setEditing(undefined)}>Cancel</Button></div>
      </DraftForm>}
      {message && <Alert><AlertDescription>{message}</AlertDescription></Alert>}
      {notes.length === 0 ? <p>No notes yet.</p> : notes.map(note => (
        <article className="note" key={note.id}>
          <h3>{note.title}</h3>
          <p className="plain-text">{note.body}</p>
          <p className="note-date">Updated <time dateTime={note.updatedAt}>{new Date(note.updatedAt).toLocaleString()}</time></p>
          <div className="inline-actions">
            <Button type="button" variant="outline" disabled={pending || Boolean(editing)} onClick={() => setEditing(note)}>Edit note</Button>
            <Button type="button" variant="outline" disabled={pending || Boolean(editing)}
              onClick={() => mutate({ action: "deleteNote", noteId: note.id })}>Delete note</Button>
          </div>
        </article>
      ))}
    </section>
  );
}

export function RemoveRepository({ repositoryId, fullName }: { repositoryId: string; fullName: string }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function remove() {
    setPending(true);
    setMessage("");
    try {
      await localApi("/api/repositories", { action: "remove", repositoryId, confirm: fullName });
      router.replace("/");
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The repository could not be removed.");
    } finally { setPending(false); }
  }

  return (
    <section className="panel" aria-label="Local repository removal">
      {confirm ? (
        <>
          <h2>Permanently remove {fullName}?</h2>
          <p>This deletes the local catalogue entry and its notes and settings.</p>
          <div className="inline-actions">
            <Button type="button" variant="destructive" disabled={pending} onClick={remove}>Confirm local removal</Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirm(false)}>Cancel</Button>
          </div>
        </>
      ) : <Button type="button" variant="outline" onClick={() => setConfirm(true)}>Remove from catalogue</Button>}
      {message && <Alert><AlertDescription>{message}</AlertDescription></Alert>}
    </section>
  );
}
