"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { LocalApiError, localApi } from "./client-http";

type Outcome = "saved" | "removed" | "not-saved";
type Phase = "initial" | "ready" | "checking" | { unresolved: string };

// Keep only the pending ID so a reload in this tab can finish the status check.
function remember(key: string, operationId: string) {
  try { sessionStorage.setItem(key, operationId); } catch { /* Storage is optional. */ }
}

function forget(key: string, operationId: string) {
  try {
    if (sessionStorage.getItem(key) === operationId) sessionStorage.removeItem(key);
  } catch { /* The in-memory check still works. */ }
}

export function useSaveOperation(kind: "note" | "credential",
  onResult: (outcome: Outcome, error?: string) => void, repositoryId = "") {
  const key = `repository-manager:pending:${kind}:${repositoryId}`;
  const [phase, setPhase] = useState<Phase>("initial");

  async function check(operationId: string, error?: string) {
    setPhase("checking");
    let result: { outcome: Outcome };
    try {
      result = await localApi("/api/save-status", { kind, operationId }, AbortSignal.timeout(10_000));
      if (!["saved", "removed", "not-saved"].includes(result.outcome)) throw new Error();
    } catch {
      setPhase({ unresolved: operationId });
      return;
    }
    forget(key, operationId);
    setPhase("ready");
    onResult(result.outcome, error);
  }

  const restore = useEffectEvent(() => {
    let id: string | null = null;
    try { id = sessionStorage.getItem(key); } catch { /* Storage is optional. */ }
    if (id) void check(id);
    else setPhase("ready");
  });
  useEffect(() => {
    const timer = window.setTimeout(restore, 0);
    return () => window.clearTimeout(timer);
  }, [key]);

  async function create<T>(path: string, fields: Record<string, unknown>) {
    if (phase !== "ready") return;
    const operationId = crypto.randomUUID();
    remember(key, operationId);
    try {
      const result = await localApi<T>(path, { ...fields, operationId }, AbortSignal.timeout(60_000));
      if (kind === "credential" ? !Array.isArray(result) :
        !result || typeof result !== "object" || !("saved" in result) || result.saved !== true) {
        throw new Error("Unconfirmed save.");
      }
      forget(key, operationId);
      return result;
    } catch (error) {
      if (error instanceof LocalApiError && error.status < 500 && error.status !== 408) {
        forget(key, operationId);
        throw error;
      }
      await check(operationId, error instanceof LocalApiError ? error.message : undefined);
    }
  }

  const feedback = phase === "checking" ? <p role="status">Checking whether the {kind} was saved…</p> :
    typeof phase === "object" ? <Alert><AlertDescription>
      <p>Could not confirm whether the {kind} was saved. Check again before submitting another {kind}.</p>
      <Button type="button" variant="outline" onClick={() => void check(phase.unresolved)}>Check save status</Button>
    </AlertDescription></Alert> : null;
  return { create, blocked: phase !== "ready", feedback };
}
