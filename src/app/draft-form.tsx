"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { draftBaseline, draftChanged } from "./draft-state";
import { leavingAllowed, requestLeave } from "./leave-guard";
import { PostForm } from "./post-form";

let dirtyForms = 0;

function confirmLeave(event: BeforeUnloadEvent) {
  if (leavingAllowed()) return;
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
  event.preventDefault();
  requestLeave(target.href);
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

export function DraftForm({ initial, save, resetOnSave = false, onSaved, onCancel, className, children, blocked = false }: {
  initial: Record<string, string>;
  save: (fields: Record<string, FormDataEntryValue>, submitter: string) => Promise<boolean>;
  resetOnSave?: boolean;
  blocked?: boolean;
  onSaved?: () => void;
  onCancel?: () => void;
  className?: string;
  children: ReactNode;
}) {
  const baseline = useRef(initial);
  const saving = useRef(false);
  const cancel = useRef(onCancel);
  const hasCancel = Boolean(onCancel);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => dirty ? trackDraft() : undefined, [dirty]);

  useEffect(() => { cancel.current = onCancel; });

  useEffect(() => {
    if (!hasCancel || blocked || pending) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="alertdialog"], [role="dialog"]')) return;
      event.preventDefault();
      cancel.current?.();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [hasCancel, blocked, pending]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || blocked) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const fields = Object.fromEntries(data);
    saving.current = true;
    setPending(true);
    try {
      const button = (event.nativeEvent as SubmitEvent).submitter;
      if (!await save(fields, button instanceof HTMLButtonElement ? button.value : "")) return;
      if (resetOnSave) {
        form.reset();
        baseline.current = draftBaseline(new FormData(form));
      } else {
        baseline.current = draftBaseline(data);
      }
      setDirty(false);
      onSaved?.();
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return <PostForm className={className} busy={pending || blocked} onSubmit={submit} onChange={(event) => {
    setDirty(draftChanged(baseline.current, new FormData(event.currentTarget)));
  }}>
    {children}
    {dirty && <p role="status">Unsaved changes</p>}
  </PostForm>;
}
