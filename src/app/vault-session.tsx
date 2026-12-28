"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { localApi, vaultChannelName } from "./client-http";

type VaultResponse = { exists: boolean } & (
  { unlocked: false } | { unlocked: true; expires: number; now: number }
);
type VaultStatus = { exists: boolean; unlocked: boolean; deadline?: number };
type Action = "create" | "unlock" | "change" | "lock";
type Activity = "editor" | "sync" | "bulk";

const VaultContext = createContext<{
  status?: VaultStatus;
  unavailable: boolean;
  generation: number;
  pending: boolean;
  update: (action: Action, fields?: Record<string, FormDataEntryValue | null>) => Promise<void>;
  active?: Activity;
  register: (kind: Activity) => () => void;
  showUnlock: (open: boolean) => void;
  unlocking: boolean;
} | null>(null);

export function useVault() {
  const vault = useContext(VaultContext);
  if (!vault) throw new Error("Missing vault provider.");
  return vault;
}

export function useVaultActivity(active: boolean, kind: Activity = "editor") {
  const { register } = useVault();
  useEffect(() => active ? register(kind) : undefined, [active, kind, register]);
}

export function VaultProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<VaultStatus>();
  const [unavailable, setUnavailable] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [pending, setPending] = useState(false);
  const [unlocking, showUnlock] = useState(false);
  const [activities, setActivities] = useState({ bulk: 0, sync: 0, editor: 0 });
  const check = useRef<AbortController>(null);
  const channel = useRef<BroadcastChannel>(null);
  const lastChange = useRef(0);

  const register = useCallback((kind: Activity) => {
    setActivities(count => ({ ...count, [kind]: count[kind] + 1 }));
    return () => setActivities(count => ({ ...count, [kind]: count[kind] - 1 }));
  }, []);

  const accept = useCallback((response: VaultResponse, started: number) => {
    // Measure against server time and count transit time against the session.
    const deadline = response.unlocked ? started + (response.expires - response.now) : undefined;
    const unlocked = deadline !== undefined && deadline > Date.now();
    setStatus({ exists: response.exists, unlocked, deadline: unlocked ? deadline : undefined });
    if (unlocked) showUnlock(false);
    setUnavailable(false);
  }, []);

  const refresh = useCallback(async () => {
    check.current?.abort();
    const request = new AbortController();
    check.current = request;
    const started = Date.now();
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(2500)]);
      const response = await localApi<VaultResponse>("/api/vault", undefined, signal);
      if (!request.signal.aborted) accept(response, started);
    } catch {
      if (!request.signal.aborted) setUnavailable(true);
    }
  }, [accept]);

  useEffect(() => {
    const broadcast = typeof BroadcastChannel === "function" ? new BroadcastChannel(vaultChannelName) : null;
    channel.current = broadcast;
    if (broadcast) broadcast.onmessage = () => {
      // Messages invalidate local values. Only the server can confirm an unlock.
      lastChange.current++;
      setGeneration(value => value + 1);
      setStatus({ exists: true, unlocked: false });
      void refresh();
    };
    const initial = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, 3000);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(initial);
      check.current?.abort();
      broadcast?.close();
      channel.current = null;
      window.clearInterval(timer);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refresh]);

  const deadline = status?.deadline;
  useEffect(() => {
    if (!deadline) return;
    // Hide protected UI even if the server stops responding. Never lock a newer
    // session on the server just because this tab's last known deadline passed.
    const timer = window.setTimeout(() => {
      setStatus(current => current?.deadline === deadline ? { exists: true, unlocked: false } : current);
      void refresh();
    }, Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [deadline, refresh]);

  async function update(action: Action, fields?: Record<string, FormDataEntryValue | null>) {
    const change = lastChange.current;
    setPending(true);
    try {
      const started = Date.now();
      const response = await localApi<VaultResponse>("/api/vault", { action, ...fields });
      check.current?.abort();
      setGeneration(value => value + 1);
      if (change === lastChange.current) accept(response, started);
      else void refresh();
      channel.current?.postMessage("changed");
    } finally {
      setPending(false);
    }
  }

  const active = activities.bulk ? "bulk" : activities.sync ? "sync" : activities.editor ? "editor" : undefined;
  return <VaultContext.Provider value={{ status, unavailable, generation, pending, update,
    register, active, unlocking, showUnlock }}>{children}</VaultContext.Provider>;
}
