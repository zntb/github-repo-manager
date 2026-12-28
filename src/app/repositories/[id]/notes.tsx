"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DraftForm } from "../../draft-form";
import { useSaveOperation } from "../../save-operation";
import { useCatalogueReturnHref } from "../../repository-link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Note } from "@/lib/notes";
import { LocalApiError, localApi } from "../../client-http";
import { EditConflict } from "./edit-conflict";

export function RepositoryNotes({ repositoryId, notes }: { repositoryId: string; notes: Note[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Note | "new">();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const operation = useSaveOperation("note", (outcome, error) => {
    if (outcome === "not-saved") {
      setMessage(error ?? "No saved note was found. Review the notes before trying again.");
      return;
    }
    setEditing(undefined);
    setConfirmation(outcome === "saved" ? "Note saved. Confirmed after checking the catalogue." :
      "The note was saved and has since been deleted.");
    router.refresh();
  }, repositoryId);
  const pending = saving || operation.blocked;
  const latest = editing && editing !== "new" ? notes.find(note => note.id === editing.id) : undefined;
  const conflict = editing && editing !== "new" && latest?.revision !== editing.revision;

  function edit(note?: Note | "new") {
    setMessage("");
    setConfirmation("");
    setEditing(note);
  }

  async function mutate(fields: Record<string, unknown>) {
    setSaving(true);
    setMessage("");
    setConfirmation("");
    try {
      if (fields.action === "saveNote" && fields.noteId === undefined) {
        if (!await operation.create("/api/repositories", { ...fields, repositoryId })) return false;
      } else await localApi("/api/repositories", { ...fields, repositoryId });
      setEditing(undefined);
      router.refresh();
      return true;
    } catch (error) {
      if (error instanceof LocalApiError && error.code === "stale") {
        if (fields.action === "deleteNote") setMessage(error.message);
        router.refresh();
      } else setMessage(error instanceof Error ? error.message : "The note could not be saved.");
      return false;
    } finally { setSaving(false); }
  }

  return (
    <section className="panel" aria-labelledby="notes-heading">
      <div className="section-heading">
        <h2 id="notes-heading">Notes</h2>
        <Button type="button" disabled={pending || Boolean(editing)} onClick={() => edit("new")}>Add note</Button>
      </div>
      {editing && <DraftForm className="form-stack note-form" key={editing === "new" ? "new" : `${editing.id}-${editing.revision}`}
        initial={{ title: editing === "new" ? "" : editing.title, body: editing === "new" ? "" : editing.body }}
        save={(fields, submitter) => editing === "new" || submitter === "copy"
          ? mutate({ action: "saveNote", ...fields })
          : mutate({ action: "saveNote", ...fields, noteId: editing.id, revision: editing.revision })}
        blocked={operation.blocked} onCancel={() => edit()}>
        <label htmlFor="note-title">Note title</label>
        <Input id="note-title" name="title" defaultValue={editing === "new" ? "" : editing.title} maxLength={160} required />
        <label htmlFor="note-body">Note body</label>
        <Textarea id="note-body" name="body" defaultValue={editing === "new" ? "" : editing.body} rows={6} maxLength={65_536} />
        {conflict && <EditConflict copyNote load={() => edit(latest)}
          saved={latest && <><h3>{latest.title}</h3><p className="plain-text">{latest.body}</p></>} />}
        <div className="inline-actions">{!conflict && <Button type="submit" disabled={pending}>Save note</Button>}
          <Button type="button" variant="outline" disabled={pending} onClick={() => edit()}>Cancel</Button></div>
      </DraftForm>}
      {operation.feedback}
      {confirmation && <p role="status">{confirmation}</p>}
      {message && <Alert><AlertDescription>{message}</AlertDescription></Alert>}
      {notes.length === 0 ? <p>No notes yet.</p> : notes.map(note => (
        <article className="note" key={note.id}>
          <h3>{note.title}</h3>
          <p className="plain-text">{note.body}</p>
          <p className="note-date">Updated <time dateTime={note.updatedAt}>{new Date(note.updatedAt).toLocaleString()}</time></p>
          <div className="inline-actions">
            <Button type="button" variant="outline" disabled={pending || Boolean(editing)} onClick={() => edit(note)}>Edit note</Button>
            <Button type="button" variant="outline" disabled={pending || Boolean(editing)}
              onClick={() => mutate({ action: "deleteNote", noteId: note.id, revision: note.revision })}>Delete note</Button>
          </div>
        </article>
      ))}
    </section>
  );
}

export function RemoveRepository({ repositoryId, fullName, revision }: { repositoryId: string; fullName: string; revision: number }) {
  const router = useRouter();
  const returnHref = useCatalogueReturnHref();
  const [confirm, setConfirm] = useState<number>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function remove() {
    setPending(true);
    setMessage("");
    try {
      await localApi("/api/repositories", { action: "remove", repositoryId, confirm: fullName, revision: confirm });
      router.replace(returnHref);
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The repository could not be removed.");
      if (error instanceof LocalApiError && error.code === "stale") {
        setConfirm(undefined);
        router.refresh();
      }
    } finally { setPending(false); }
  }

  return (
    <section id="local-removal" className="panel" aria-label="Local repository removal">
      {confirm ? (
        <>
          <h2>Permanently remove {fullName}?</h2>
          <p>This deletes the local catalogue entry, notes, tags, setup profiles and saved environment values. Nothing on GitHub will change.</p>
          <div className="inline-actions">
            <Button type="button" variant="destructive" disabled={pending} onClick={remove}>Confirm local removal</Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirm(undefined)}>Cancel</Button>
          </div>
        </>
      ) : <Button type="button" variant="outline" onClick={() => { setMessage(""); setConfirm(revision); }}>Remove from catalogue</Button>}
      {message && <Alert><AlertDescription>{message}</AlertDescription></Alert>}
    </section>
  );
}
