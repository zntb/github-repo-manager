"use client";

import { useEffect } from "react";

/** `/` moves to the catalogue search field. `Esc` closes an open panel, such as Saved views. */
function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

export function KeyboardShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (document.querySelector('[role="alertdialog"], [role="dialog"]')) return;
      if (event.key === "/") {
        if (isTyping(event.target)) return;
        const search = document.getElementById("catalogue-search");
        if (!(search instanceof HTMLInputElement)) return;
        event.preventDefault();
        search.focus();
        search.select();
        return;
      }
      if (event.key !== "Escape") return;
      const panel = event.target instanceof HTMLElement ? event.target.closest("details[open]") : null;
      if (!(panel instanceof HTMLDetailsElement)) return;
      event.preventDefault();
      panel.open = false;
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
  return null;
}
