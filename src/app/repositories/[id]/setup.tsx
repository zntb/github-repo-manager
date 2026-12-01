"use client";

import { PostForm } from "../../post-form";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { setupKinds, type EnvironmentVariable, type SetupItem, type SetupProfile } from "@/lib/setup";
import { localApi, vaultChannelName } from "../../client-http";

type Fields = Record<string, unknown>;
type Write = (fields: Fields) => Promise<boolean>;
type Reveal = { id: string; value: string; expires: number };

function formFields(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
}

function ItemEditor({ item, write, finish }: { item?: SetupItem; write: Write; finish: () => void }) {
  return <PostForm className="form-stack note-form" onSubmit={async (event) => {
    if (await write({ action: "saveItem", ...formFields(event), itemId: item?.id })) finish();
  }}>
    <label>Setup item type <select name="kind" defaultValue={item?.kind}>
      {Object.entries(setupKinds).map(([kind, label]) => <option value={kind} key={kind}>{label}</option>)}
    </select></label>
    <label>Item name <input name="label" required maxLength={120} defaultValue={item?.label} /></label>
    <label>Command or version <textarea name="value" required maxLength={8192} defaultValue={item?.value} rows={2} /></label>
    <div className="inline-actions"><button>Save setup item</button>
      <button type="button" className="secondary-button" onClick={finish}>Cancel</button></div>
  </PostForm>;
}

function VariableEditor({ variable, write, finish }: { variable?: EnvironmentVariable; write: Write; finish: () => void }) {
  return <PostForm className="form-stack note-form" onSubmit={async (event) => {
    if (await write({ action: "saveVariable", ...formFields(event), variableId: variable?.id })) finish();
  }}>
    <label>Variable name <input name="name" required maxLength={128} defaultValue={variable?.name} /></label>
    <label>Example value <input name="example" maxLength={8192} defaultValue={variable?.example} /></label>
    <p>Examples are visible placeholders.</p>
    <div className="inline-actions"><button>Save variable</button>
      <button type="button" className="secondary-button" onClick={finish}>Cancel</button></div>
  </PostForm>;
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
  const [secretFor, setSecretFor] = useState<string>();
  const save = (fields: Fields) => write({ ...fields, profileId: profile.id });

  return <section className="panel" aria-label={profile.label}>
    <div className="section-heading">
      <h2>{profile.label}</h2>
      <PostForm className="inline-actions" onSubmit={async (event) => { await save({ action: "saveProfile", ...formFields(event) }); }}>
        <label>Profile name <input name="label" defaultValue={profile.label} required maxLength={100} /></label>
        <button className="secondary-button">Rename profile</button>
        <button className="secondary-button" type="button" onClick={() => {
          if (window.confirm(`Delete the ${profile.label} setup profile and its saved values?`)) {
            clearReveal();
            void save({ action: "deleteProfile" });
          }
        }}>Delete profile</button>
      </PostForm>
    </div>
    <h3>Commands and runtimes</h3>
    <button type="button" className="secondary-button" onClick={() => setEditingItem("new")}>Add setup item</button>
    {editingItem && <ItemEditor key={editingItem === "new" ? "new" : editingItem.id}
      item={editingItem === "new" ? undefined : editingItem} write={save} finish={() => setEditingItem(undefined)} />}
    {profile.items.length === 0 && <p>No commands or runtime versions saved.</p>}
    {profile.items.map(item => <article className="note" key={item.id}>
      <h4>{item.label}</h4>
      <p>{setupKinds[item.kind]} <code className="plain-text">{item.value}</code></p>
      <div className="inline-actions">
        {item.kind !== "runtime" && <button className="secondary-button" type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(item.value); notify("Command copied."); }
          catch { notify("Clipboard access is unavailable."); }
        }}>Copy command</button>}
        <button className="secondary-button" type="button" onClick={() => setEditingItem(item)}>Edit setup item</button>
        <button className="secondary-button" type="button" onClick={() => save({ action: "deleteItem", itemId: item.id })}>Delete setup item</button>
      </div>
    </article>)}
    <h3>Environment variables</h3>
    <button type="button" className="secondary-button" onClick={() => setEditingVariable("new")}>Add variable</button>
    {editingVariable && <VariableEditor key={editingVariable === "new" ? "new" : editingVariable.id}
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
          <button type="button" className="secondary-button" onClick={() => reveal?.id === variable.id
            ? clearReveal() : readActual(profile.id, variable.id, false)}>{reveal?.id === variable.id ? "Mask actual value" : "Reveal actual value"}</button>
          <button type="button" className="secondary-button" onClick={() => readActual(profile.id, variable.id, true)}>Copy actual value</button>
          <button type="button" className="secondary-button" onClick={() => {
            clearReveal();
            void save({ action: "removeActual", variableId: variable.id });
          }}>Remove actual value</button>
        </>}
        <button type="button" className="secondary-button" onClick={() => setSecretFor(variable.id)}>Set actual value</button>
        <button type="button" className="secondary-button" onClick={() => setEditingVariable(variable)}>Edit variable</button>
        <button type="button" className="secondary-button" onClick={() => {
          clearReveal();
          void save({ action: "deleteVariable", variableId: variable.id });
        }}>Delete variable</button>
      </div>
      {secretFor === variable.id && <PostForm className="form-stack note-form" onSubmit={async (event) => {
        const form = event.currentTarget;
        const fields = formFields(event);
        form.reset();
        clearReveal();
        if (await save({ action: "saveActual", ...fields, variableId: variable.id })) setSecretFor(undefined);
      }}>
        <label>Actual value <input type="password" autoComplete="off" name="actual" maxLength={16_384} /></label>
        <div className="inline-actions"><button>Save actual value</button>
          <button type="button" className="secondary-button" onClick={() => setSecretFor(undefined)}>Cancel</button></div>
      </PostForm>}
    </article>)}
  </section>;
}

export function RepositorySetup({ repositoryId, profiles }: { repositoryId: string; profiles: SetupProfile[] }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [reveal, setReveal] = useState<Reveal>();
  const generation = useRef(0);

  function clearReveal() { generation.current++; setReveal(undefined); }

  useEffect(() => {
    const channel = new BroadcastChannel(vaultChannelName);
    const invalidate = () => { generation.current++; };
    channel.onmessage = (event) => { if (event.data === "locked") { invalidate(); setReveal(undefined); } };
    const hide = () => { if (document.hidden) { invalidate(); setReveal(undefined); } };
    document.addEventListener("visibilitychange", hide);
    return () => { invalidate(); channel.close(); document.removeEventListener("visibilitychange", hide); };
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
    setError("");
    setMessage("");
    try { await localApi("/api/setup", { ...fields, repositoryId }); router.refresh(); return true; }
    catch (error) { setError(error instanceof Error ? error.message : "The setup change could not be saved."); return false; }
  }

  async function readActual(profileId: string, variableId: string, copy: boolean) {
    clearReveal();
    const request = generation.current;
    setError("");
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
      if (generation.current === request) setError(error instanceof Error ? error.message : "The actual value is unavailable.");
    }
  }

  return <>
    <section className="panel" aria-labelledby="setup-heading">
      <h2 id="setup-heading">Setup &amp; Environment</h2>
      <p>Commands are saved as text. Use the <Link href="/vault">vault</Link> for actual environment values.</p>
      <PostForm className="inline-actions" onSubmit={async (event) => {
        const form = event.currentTarget;
        if (await write({ action: "saveProfile", ...formFields(event) })) form.reset();
      }}>
        <label>New profile name <input name="label" required maxLength={100} placeholder="Development" /></label>
        <button>Add profile</button>
      </PostForm>
      {profiles.length === 0 && <p>No setup profiles yet.</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </section>
    {profiles.map(profile => <ProfileCard key={profile.id} profile={profile} write={write}
      readActual={readActual} reveal={reveal} clearReveal={clearReveal} notify={setMessage} />)}
  </>;
}
