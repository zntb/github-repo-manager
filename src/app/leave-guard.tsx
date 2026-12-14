"use client";

import { useEffect, useState } from "react";
import { ConfirmDialog } from "./confirm-dialog";

let pendingHref: string | null = null;
let leaving = false;
const listeners = new Set<() => void>();

/** Blocked link click from a dirty form. The guard shows the dialog instead of a browser prompt. */
export function requestLeave(href: string) {
  pendingHref = href;
  for (const listener of listeners) listener();
}

/** True while the confirmed navigation runs, so the unload prompt stays quiet. */
export function leavingAllowed() {
  return leaving;
}

export function LeaveGuard() {
  const [href, setHref] = useState<string | null>(null);

  useEffect(() => {
    const update = () => setHref(pendingHref);
    listeners.add(update);
    return () => { listeners.delete(update); };
  }, []);

  if (!href) return null;
  return <ConfirmDialog open onOpenChange={(open) => {
    if (open) return;
    pendingHref = null;
    setHref(null);
  }} title="Leave this page?" description="You have unsaved changes. They will be lost."
    confirmLabel="Leave page" cancelLabel="Stay on this page"
    onConfirm={() => {
      leaving = true;
      pendingHref = null;
      window.location.assign(href);
    }} />;
}
