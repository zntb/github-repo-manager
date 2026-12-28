"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PostForm } from "../../post-form";
import { DraftForm } from "../../draft-form";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { setupKinds, type EnvironmentVariable, type SetupItem, type SetupProfile } from "@/lib/setup";
import { LocalApiError, localApi } from "../../client-http";
import { ConfirmDialog } from "../../confirm-dialog";
import { useVault, useVaultActivity } from "../../vault-session";
import { UnlockVaultLink } from "../../vault-controls";
import { EditConflict } from "./edit-conflict";

type Fields = Record<string, unknown>;
type Write = (fields: Fields) => Promise<boolean>;
type Reveal = { id: string; value: string; expires: number };

function formFields(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
}

function ItemEditor({ item, latest, load, write, finish }: {
  item?: SetupItem; latest?: SetupItem; load: () => void; write: Write; finish: () => void;
}) {
  const conflict = item && item.revision !== latest?.revision;
  return <DraftForm className="form-stack note-form"
    initial={{ kind: item?.kind ?? "install", label: item?.label ?? "", value: item?.value ?? "" }}
    save={fields => write({ action: "saveItem", ...fields, itemId: item?.id, revision: item?.revision })} onSaved={finish} onCancel={finish}>
    <label>Setup item type <NativeSelect name="kind" defaultValue={item?.kind}>
      {Object.entries(setupKinds).map(([kind, label]) => <option value={kind} key={kind}>{label}</option>)}
    </NativeSelect></label>
    <label>Item name <Input name="label" required maxLength={120} defaultValue={item?.label} /></label>
    <label>Command or version <Textarea name="value" required maxLength={8192} defaultValue={item?.value} rows={2} /></label>
    {conflict && <EditConflict load={load} saved={latest && <>
      <p>{setupKinds[latest.kind]} · {latest.label}</p><p className="plain-text">{latest.value}</p>
    </>} />}
    <div className="inline-actions"><Button type="submit" disabled={conflict}>Save setup item</Button>
      <Button type="button" variant="outline" onClick={finish}>Cancel</Button></div>
  </DraftForm>;
}

function VariableEditor({ variable, latest, load, write, finish }: {
  variable?: EnvironmentVariable; latest?: EnvironmentVariable; load: () => void; write: Write; finish: () => void;
}) {
  const conflict = variable && variable.revision !== latest?.revision;
  return <DraftForm className="form-stack note-form"
    initial={{ name: variable?.name ?? "", example: variable?.example ?? "" }}
    save={fields => write({ action: "saveVariable", ...fields, variableId: variable?.id, revision: variable?.revision })} onSaved={finish} onCancel={finish}>
    <label>Variable name <Input name="name" required maxLength={128} defaultValue={variable?.name} /></label>
    <label>Example value <Input name="example" maxLength={8192} defaultValue={variable?.example} /></label>
    <p>Examples are visible placeholders.</p>
    {conflict && <EditConflict load={load} saved={latest && <>
      <p>{latest.name}</p><p className="plain-text">Example {latest.example}</p>
    </>} />}
    <div className="inline-actions"><Button type="submit" disabled={conflict}>Save variable</Button>
      <Button type="button" variant="outline" onClick={finish}>Cancel</Button></div>
  </DraftForm>;
}

function LockedProfile({ profile }: { profile: SetupProfile }) {
  return <section className="panel" aria-label={profile.label}>
    <h2>{profile.label}</h2>
    <h3>Commands and runtimes</h3>
    {profile.items.length === 0 ? <p>No commands or runtime versions saved.</p> :
      <ul className="record-list">{profile.items.map(item => <li key={item.id}>
        <strong>{item.label}</strong><span>{setupKinds[item.kind]} · value hidden</span>
      </li>)}</ul>}
    <h3>Environment variables</h3>
    {profile.variables.length === 0 ? <p>No environment variables saved.</p> :
      <ul className="record-list">{profile.variables.map(variable => <li key={variable.id}>
        <strong><code>{variable.name}</code></strong>
        <span>{variable.hasActual ? "Actual value saved" : "No actual value"} · example hidden</span>
      </li>)}</ul>}
  </section>;
}

function ProfileCard({ profile, write, readActual, reveal, clearReveal, notify }: {
  profile: SetupProfile;
  write: Write;
  readActual: (profileId: string, variableId: string, copy: boolean) => Promise<void>;
  reveal?: Reveal;
  clearReveal: () => void;
  notify: (message: string) => void;
}) {
  const [editingItem, setEditingItem] = useState<SetupItem | "new">();
  const [editingVariable, setEditingVariable] = useState<EnvironmentVariable | "new">();
  const [secretFor, setSecretFor] = useState<{ id: string; revision: number }>();
  const [confirmingDelete, setConfirmingDelete] = useState<number>();
  const [renaming, setRenaming] = useState<Pick<SetupProfile, "label" | "revision">>();
  useVaultActivity(Boolean(editingItem || editingVariable || secretFor || renaming));
  const original = renaming ?? profile;
  const renameConflict = original.revision !== profile.revision;
  const latestItem = editingItem && editingItem !== "new" ? profile.items.find(item => item.id === editingItem.id) : undefined;
  const latestVariable = editingVariable && editingVariable !== "new"
    ? profile.variables.find(variable => variable.id === editingVariable.id) : undefined;
  const save = (fields: Fields) => write({ ...fields, profileId: profile.id });

  return <section className="panel" aria-label={profile.label}>
    <div className="section-heading">
      <h2>{profile.label}</h2>
      <DraftForm key={original.revision} className="inline-actions" initial={{ label: original.label }}
        save={fields => save({ action: "saveProfile", ...fields, revision: original.revision })} onSaved={() => setRenaming(undefined)}>
        <label>Profile name <Input name="label" defaultValue={original.label} required maxLength={100}
          onChange={() => setRenaming({ label: original.label, revision: original.revision })} /></label>
        <Button type="submit" variant="outline" disabled={!renaming || renameConflict}>Rename profile</Button>
        <Button variant="outline" type="button" onClick={() => setConfirmingDelete(profile.revision)}>Delete profile</Button>
        {renameConflict && <EditConflict load={() => setRenaming(undefined)} saved={<p>{profile.label}</p>} />}
      </DraftForm>
    </div>
    <ConfirmDialog open={confirmingDelete !== undefined} onOpenChange={open => { if (!open) setConfirmingDelete(undefined); }} destructive confirmLabel="Delete profile"
      title={`Delete the ${profile.label} profile?`}
      description="Its commands, runtime versions, and saved environment values are deleted."
      onConfirm={() => { clearReveal(); void save({ action: "deleteProfile", revision: confirmingDelete }); }} />
    <h3>Commands and runtimes</h3>
    <Button type="button" variant="outline" disabled={Boolean(editingItem)} onClick={() => setEditingItem("new")}>Add setup item</Button>
    {editingItem && <ItemEditor key={editingItem === "new" ? "new" : `${editingItem.id}-${editingItem.revision}`}
      latest={latestItem} load={() => setEditingItem(latestItem)}
      item={editingItem === "new" ? undefined : editingItem} write={save} finish={() => setEditingItem(undefined)} />}
    {profile.items.length === 0 && <p>No commands or runtime versions saved.</p>}
    {profile.items.map(item => <article className="note" key={item.id}>
      <h4>{item.label}</h4>
      <p>{setupKinds[item.kind]} <code className="plain-text">{item.value}</code></p>
      <div className="inline-actions">
        {item.kind !== "runtime" && <Button variant="outline" type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(item.value); notify("Command copied."); }
          catch { notify("Clipboard access is unavailable."); }
        }}>Copy command</Button>}
        <Button variant="outline" type="button" disabled={Boolean(editingItem)} onClick={() => setEditingItem(item)}>Edit setup item</Button>
        <Button variant="outline" type="button" onClick={() => save({ action: "deleteItem", itemId: item.id, revision: item.revision })}>Delete setup item</Button>
      </div>
    </article>)}
    <h3>Environment variables</h3>
    <Button type="button" variant="outline" disabled={Boolean(editingVariable)} onClick={() => setEditingVariable("new")}>Add variable</Button>
    {editingVariable && <VariableEditor key={editingVariable === "new" ? "new" : `${editingVariable.id}-${editingVariable.revision}`}
      latest={latestVariable} load={() => setEditingVariable(latestVariable)}
      variable={editingVariable === "new" ? undefined : editingVariable} write={save} finish={() => setEditingVariable(undefined)} />}
    {profile.variables.length === 0 && <p>No environment variables saved.</p>}
    {profile.variables.map(variable => <article className="note" key={variable.id}>
      <h4><code>{variable.name}</code></h4>
      {variable.example && <p>Example <code className="plain-text">{variable.example}</code></p>}
      {variable.hasActual && (reveal?.id === variable.id
        ? <p>Actual value <code className="secret-value">{reveal.value}</code></p>
        : <p>Actual value masked</p>)}
      <div className="inline-actions">
        {variable.hasActual && <>
          <Button type="button" variant="outline" onClick={() => reveal?.id === variable.id
            ? clearReveal() : readActual(profile.id, variable.id, false)}>{reveal?.id === variable.id ? "Mask actual value" : "Reveal actual value"}</Button>
          <Button type="button" variant="outline" onClick={() => readActual(profile.id, variable.id, true)}>Copy actual value</Button>
          <Button type="button" variant="outline" onClick={() => {
            clearReveal();
            void save({ action: "removeActual", variableId: variable.id, revision: variable.revision });
          }}>Remove actual value</Button>
        </>}
        <Button type="button" variant="outline" onClick={() => setSecretFor({ id: variable.id, revision: variable.revision })}>Set actual value</Button>
        <Button type="button" variant="outline" disabled={Boolean(editingVariable)} onClick={() => setEditingVariable(variable)}>Edit variable</Button>
        <Button type="button" variant="outline" onClick={() => {
          clearReveal();
          void save({ action: "deleteVariable", variableId: variable.id, revision: variable.revision });
        }}>Delete variable</Button>
      </div>
      {secretFor?.id === variable.id && secretFor.revision === variable.revision && <PostForm className="form-stack note-form" onSubmit={async (event) => {
        const form = event.currentTarget;
        const fields = formFields(event);
        form.reset();
        clearReveal();
        if (await save({ action: "saveActual", ...fields, variableId: variable.id, revision: secretFor.revision })) setSecretFor(undefined);
      }}>
        <label>Actual value <Input type="password" autoComplete="off" name="actual" required maxLength={16_384} /></label>
        <div className="inline-actions"><Button type="submit">Save actual value</Button>
          <Button type="button" variant="outline" onClick={() => setSecretFor(undefined)}>Cancel</Button></div>
      </PostForm>}
    </article>)}
  </section>;
}

export function RepositorySetup({ repositoryId, profiles, unlocked }: {
  repositoryId: string;
  profiles: SetupProfile[];
  unlocked: boolean;
}) {
  const router = useRouter();
  const { status, generation: session } = useVault();
  const confirmed = status?.unlocked;
  useEffect(() => {
    if (confirmed !== undefined && confirmed !== unlocked) router.refresh();
  }, [confirmed, unlocked, router]);

  if (!unlocked || !confirmed) return <>
    <section className="panel" aria-labelledby="setup-heading">
      <h2 id="setup-heading">Setup &amp; Environment</h2>
      <p>Setup values are hidden while the vault is locked.</p>
      <Alert><AlertDescription>
        <p>Unlock the vault to view, change, or delete setup values.</p>
        <UnlockVaultLink />
      </AlertDescription></Alert>
    </section>
    {profiles.map(profile => <LockedProfile key={profile.id} profile={profile} />)}
  </>;

  return <UnlockedSetup key={session} repositoryId={repositoryId} profiles={profiles} />;
}

function UnlockedSetup({ repositoryId, profiles }: { repositoryId: string; profiles: SetupProfile[] }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<{ message: string; locked?: boolean; deleted?: boolean }>();
  const [reveal, setReveal] = useState<Reveal>();
  const generation = useRef(0);
  useVaultActivity(adding || Boolean(reveal));

  function clearReveal() { generation.current++; setReveal(undefined); }

  useEffect(() => {
    const invalidate = () => { generation.current++; };
    const hide = () => { if (document.hidden) { invalidate(); setReveal(undefined); } };
    document.addEventListener("visibilitychange", hide);
    return () => { invalidate(); document.removeEventListener("visibilitychange", hide); };
  }, []);

  useEffect(() => {
    if (!reveal) return;
    const expire = () => { generation.current++; setReveal(undefined); };
    const timeout = window.setTimeout(expire, Math.max(0, reveal.expires - Date.now()));
    let active = true;
    const interval = window.setInterval(async () => {
      try {
        if (!(await localApi<{ unlocked: boolean }>("/api/vault")).unlocked && active) expire();
      } catch { if (active) expire(); }
    }, 1000);
    return () => { active = false; window.clearInterval(interval); window.clearTimeout(timeout); };
  }, [reveal]);

  async function write(fields: Fields) {
    setError(undefined);
    setMessage("");
    try { await localApi("/api/setup", { ...fields, repositoryId }); router.refresh(); return true; }
    catch (error) {
      if (error instanceof LocalApiError && error.code === "stale") {
        clearReveal();
        // Refreshing a deleted profile would unmount its editors and discard their drafts.
        if (error.status === 404) {
          setError({ message: error.message, deleted: true });
          return false;
        }
        router.refresh();
        if (fields.action === "saveActual") {
          setError({ message: `${error.message} Enter the actual value again to replace it.` });
          return false;
        }
        if (["saveProfile", "saveItem", "saveVariable"].includes(String(fields.action))) return false;
      }
      setError({ message: error instanceof Error ? error.message : "The setup change could not be saved.",
        locked: error instanceof LocalApiError && error.status === 423 });
      return false;
    }
  }

  async function readActual(profileId: string, variableId: string, copy: boolean) {
    clearReveal();
    const request = generation.current;
    setError(undefined);
    setMessage("");
    try {
      const { value, expires } = await localApi<{ value: string; expires: number }>("/api/setup", {
        action: "readActual", repositoryId, profileId, variableId,
      });
      if (generation.current !== request || Date.now() >= expires) return;
      if (copy) {
        await navigator.clipboard.writeText(value);
        setMessage("Actual value copied.");
      } else setReveal({ id: variableId, value, expires });
    } catch (error) {
      if (generation.current === request) {
        setError({ message: error instanceof Error ? error.message : "The actual value is unavailable.",
          locked: error instanceof LocalApiError && error.status === 423 });
      }
    }
  }

  return <>
    <section className="panel" aria-labelledby="setup-heading">
      <h2 id="setup-heading">Setup &amp; Environment</h2>
      <p>Values are hidden while the vault is locked. Commands are saved as text, and actual environment values stay encrypted in the <Link href="/vault">vault</Link>.</p>
      <DraftForm className="flex items-end gap-2" initial={{ label: "" }} resetOnSave onSaved={() => setAdding(false)}
        save={fields => write({ action: "saveProfile", ...fields })}>
        <label>New profile name <Input name="label" onChange={event => setAdding(Boolean(event.target.value))} required maxLength={100} placeholder="Development" /></label>
        <Button type="submit">Add profile</Button>
      </DraftForm>
      {profiles.length === 0 && <p>No setup profiles yet.</p>}
      {error && <Alert><AlertDescription>
        <p>{error.message}</p>
        {error.deleted && <>
          <p>Copy any drafts you want to keep before reloading. Reloading closes the editors.</p>
          <Button type="button" variant="outline" onClick={() => window.location.reload()}>Load latest</Button>
        </>}
        {error.locked && <Link href="/vault" target="_blank" rel="noopener noreferrer">Unlock vault</Link>}
      </AlertDescription></Alert>}
      {message && <p role="status">{message}</p>}
    </section>
    {profiles.map(profile => <ProfileCard key={profile.id} profile={profile} write={write}
      readActual={readActual} reveal={reveal} clearReveal={clearReveal} notify={setMessage} />)}
  </>;
}
