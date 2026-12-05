"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { PostForm } from "./post-form";

let dirtyForms = 0;

function confirmLeave(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

function confirmLink(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
  const target = new URL(link.href);
  const current = window.location;
  if (target.origin !== current.origin || (target.pathname === current.pathname && target.search === current.search)) return;
  if (!window.confirm("You have unsaved changes. Leave this page?")) event.preventDefault();
}

function trackDraft() {
  if (dirtyForms++ === 0) {
    document.addEventListener("click", confirmLink, true);
    window.addEventListener("beforeunload", confirmLeave);
  }
  return () => {
    if (--dirtyForms !== 0) return;
    document.removeEventListener("click", confirmLink, true);
    window.removeEventListener("beforeunload", confirmLeave);
  };
}

export function DraftForm({ initial, save, resetOnSave = false, onSaved, className, children }: {
  initial: Record<string, string>;
  save: (fields: Record<string, FormDataEntryValue>) => Promise<boolean>;
  resetOnSave?: boolean;
  onSaved?: () => void;
  className?: string;
  children: ReactNode;
}) {
  const baseline = useRef(initial);
  const saving = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => dirty ? trackDraft() : undefined, [dirty]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    saving.current = true;
    setPending(true);
    try {
      if (!await save(fields)) return;
      if (resetOnSave) {
        form.reset();
        baseline.current = initial;
      } else {
        baseline.current = Object.fromEntries(Object.keys(initial).map(key => [key, String(fields[key] ?? "")]));
      }
      setDirty(false);
      onSaved?.();
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return <PostForm className={className} busy={pending} onSubmit={submit} onChange={(event) => {
    const fields = new FormData(event.currentTarget);
    setDirty(Object.entries(baseline.current).some(([key, value]) => fields.get(key) !== value));
  }}>
    {children}
    {dirty && <p role="status">Unsaved changes</p>}
  </PostForm>;
}
