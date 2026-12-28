"use client";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { syncLabels, type BulkState, type BulkRun, type UnavailableRepository } from "@/lib/sync";
import { durationLabel } from "@/lib/relative-time";
import { LocalApiError, localApi } from "./client-http";
import { PostForm } from "./post-form";
import { ConfirmDialog } from "./confirm-dialog";
import { SyncRecovery } from "./sync-recovery";
import { SyncAccounts, type SyncAccount } from "./sync-accounts";
import { Pagination } from "./pagination";
import { catalogueHref } from "@/lib/catalogue";

function stageProgress(run: BulkRun) {
  return run.phase === "discovery"
    ? { total: run.discovery.total, processed: run.discovery.processed }
    : { total: run.total, processed: run.processed };
}

const pauseMessages = {
  "vault-locked": "Unlock the vault, then resume the pending work.",
  interrupted: "The server stopped during this run. Unlock the vault if needed, then resume.",
  "local-error": "A local error interrupted the run. Resume to try the pending work again.",
};

export function BulkSync({ accounts, linkedAccountIds, initial, visibleRetries, query, cataloguePage, reportPage, children }: {
  accounts: SyncAccount[];
  linkedAccountIds: string[];
  initial: BulkState;
  visibleRetries: Array<{ id: string; accountIds: string[] }>;
  query: string;
  cataloguePage: number;
  reportPage: number;
  children: ReactNode;
}) {
  const router = useRouter();
  const [bulk, setBulk] = useState(initial);
  const [pending, setPending] = useState(false);
  const [removing, setRemoving] = useState<UnavailableRepository>();
  const [removed, setRemoved] = useState("");
  const [selected, setSelected] = useState<string[] | undefined>(() => {
    const saved = initial.run?.accountIds;
    if (!saved || (!initial.hasIncomplete && initial.run?.status === "completed")) return;
    const available = accounts.filter(account => saved.includes(account.id));
    if (available.length && available.length < accounts.length) return available.map(account => account.id);
  });
  const [error, setError] = useState<{ message: string; locked: boolean; visible: boolean; removal?: boolean }>();
  const { run, summary } = bulk;
  const running = run?.status === "running";
  const active = running || run?.status === "paused";
  const accountIds = active ? run.accountIds ?? undefined : selected;
  const hasConnections = accounts.length > 0;
  const hasLinked = accounts.some(account => linkedAccountIds.includes(account.id));
  const selectedHasLinks = !accountIds || accountIds.some(id => linkedAccountIds.includes(id));
  const canStart = !pending && !active && accountIds?.length !== 0;
  const retryIds = visibleRetries.filter(entry => !accountIds || entry.accountIds.some(id => accountIds.includes(id)))
    .map(entry => entry.id);
  const showProgress = active || run?.status === "cancelled";
  const visible = run?.mode === "visible" || error?.visible;
  const shouldWatch = hasConnections || active || summary.length > 0;
  const lastRefresh = useRef(initial.run);
  const sample = useRef<{ id: string; at: number; processed: number } | null>(null);
  const [estimate, setEstimate] = useState<{ count: number; seconds: number | null }>({ count: 0, seconds: null });
  const panel = useRef<HTMLElement>(null);
  const visibleFeedback = useRef<HTMLDivElement>(null);
  const endpoint = reportPage > 1 ? `/api/sync?report=${reportPage}` : "/api/sync";

  /** Remaining count and estimate from the pace since the panel first saw this run. */
  function measure(state: BulkState) {
    const current = state.run;
    if (!current || (current.status !== "running" && current.status !== "paused")) {
      sample.current = null;
      return { count: 0, seconds: null };
    }
    const stage = stageProgress(current);
    const now = Date.now();
    const count = Math.max(0, stage.total - stage.processed);
    if (!sample.current || sample.current.id !== current.id) {
      sample.current = { id: current.id, at: now, processed: stage.processed };
    }
    const { at, processed } = sample.current;
    const done = stage.processed - processed;
    const seconds = done > 0 && count > 0 ? ((now - at) / done) * count / 1000 : null;
    return { count, seconds };
  }

  useEffect(() => {
    if (!shouldWatch || pending) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const updated = await localApi<BulkState>(endpoint);
        if (!stopped) {
          setBulk(updated);
          setEstimate(measure(updated));
        }
      } catch {
        // Retry the status request when the local server is reachable again.
      } finally {
        if (!stopped) timer = setTimeout(poll, running ? 450 : 1800);
      }
    }
    timer = setTimeout(poll, running ? 450 : 1800);
    return () => { stopped = true; clearTimeout(timer); };
  }, [endpoint, pending, running, shouldWatch]);

  useEffect(() => {
    const previous = lastRefresh.current;
    lastRefresh.current = run;
    if (run && run.status !== "running" && (previous?.id !== run.id || previous.status !== run.status)) router.refresh();
  }, [router, run]);

  async function submit(action: "bulk" | "connections" | "connections-full" | "resume" | "cancel" | "retry", ids?: string[], scoped = false) {
    (scoped ? visibleFeedback : panel).current?.focus();
    setPending(true);
    setError(undefined);
    setRemoved("");
    try {
      const updated = await localApi<BulkState>(endpoint, {
        accountIds: action === "cancel" || action === "resume" ? undefined : accountIds,
        action, ids, visible: scoped || undefined, runId: action === "cancel" || action === "resume" ? run?.id : undefined,
      });
      setBulk(updated);
      setEstimate(measure(updated));
    } catch (error) {
      setError({ message: error instanceof Error ? error.message : "The bulk sync failed.",
        locked: error instanceof LocalApiError && error.status === 423, visible: scoped });
    } finally { setPending(false); }
  }

  async function removeUnavailable(repo: UnavailableRepository) {
    setPending(true);
    setError(undefined);
    setRemoved("");
    try {
      await localApi("/api/repositories", {
        action: "removeUnavailable", repositoryId: repo.repositoryId, confirm: repo.fullName,
        revision: repo.revision, attemptedAt: repo.attemptedAt,
      });
      setRemoved(`Removed ${repo.fullName} from the local catalogue.`);
    } catch (error) {
      setError({ message: error instanceof Error ? error.message : "The repository could not be removed.",
        locked: false, visible: Boolean(visible), removal: true });
    } finally {
      try { setBulk(await localApi<BulkState>(endpoint)); }
      catch { /* The regular poll will refresh the report. */ }
      router.refresh();
      setPending(false);
    }
  }

  const succeeded = run?.status === "completed" && run.completed === run.total && !run.discovery.errors.length;
  const reviewOnly = run && run.unavailable.length > 0 && run.completed + run.unavailable.length === run.total && !run.discovery.errors.length;
  const feedback = <>
    {run?.status === "completed" && <Alert role={succeeded ? "status" : "alert"} variant={succeeded ? "default" : "destructive"}>
      <AlertTitle>{succeeded ? "Bulk sync completed successfully" : reviewOnly ? "Bulk sync needs review" : "Bulk sync incomplete"}</AlertTitle>
      <AlertDescription>
        {run.accountIds && <p>Sync requested for {run.accountIds.map(id => {
          const account = accounts.find(item => item.id === id);
          return account ? `@${account.login}` : "a disconnected account";
        }).join(", ")}.</p>}
        {removed && <p>{removed}</p>}
        <p>{run.completed} of {run.total} repositories synced successfully.</p>
        {(run.mode === "connections" || run.mode === "connections-full") &&
          <p>New repositories added to the catalogue: {run.discovery.added}.</p>}
        {run.unavailable.length > 0 && <>
          <p>GitHub could not find the following repositories with any linked credential. They may have been deleted, moved, or made private. Check access before removing local data.</p>
          {run.unavailable.map(repo => <div key={repo.repositoryId} className="inline-actions my-2">
            <Link href={`/repositories/${encodeURIComponent(repo.repositoryId)}#repository-credentials`}>{repo.fullName}</Link>
            {repo.fork && <span>Fork</span>}
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setRemoving(repo)}>
              Remove from catalogue
            </Button>
          </div>)}
        </>}
        {run.discovery.errors.map(problem => <div key={problem.id}>
          <p>{problem.connection} — {problem.message}</p>
          <SyncRecovery failure={problem} />
        </div>)}
      </AlertDescription>
    </Alert>}
    {error && <Alert variant="destructive">
      <AlertTitle>{error.removal ? "Local removal failed" : "Bulk sync failed"}</AlertTitle>
      <AlertDescription>
        <p>{error.message}</p>
        {error.locked && <SyncRecovery failure={{ failureCode: "vault-locked" }} />}
      </AlertDescription>
    </Alert>}
  </>;

  if (!shouldWatch && !run && !error) return children;
  return <>
    {removing && <ConfirmDialog open onOpenChange={open => { if (!open) setRemoving(undefined); }}
      destructive title={`Permanently remove ${removing.fullName}?`} confirmLabel="Confirm local removal"
      description="This deletes the local catalogue entry, notes, tags, setup profiles and saved environment values. Nothing on GitHub will change."
      onConfirm={() => void removeUnavailable(removing)} />}
    {retryIds.length > 0 && <PostForm className="mb-3" onSubmit={(event) => {
      event.preventDefault();
      void submit("bulk", retryIds, true);
    }}><Button type="submit" variant="outline" disabled={!canStart}>
      Retry visible incomplete syncs ({retryIds.length}){accountIds && " for selected accounts"}
    </Button></PostForm>}
    {(visible || visibleRetries.length > 0) && <div ref={visibleFeedback} tabIndex={-1}
      aria-label="Visible sync status" className={visible ? "mb-3" : undefined}>{visible && feedback}</div>}
    {children}
    <section ref={panel} className="panel bulk-panel" aria-labelledby="bulk-heading" tabIndex={0}>
      <div className="section-heading">
        <h2 id="bulk-heading">Bulk sync</h2>
        {hasConnections && <Link href="/vault">Vault</Link>}
      </div>
      <SyncAccounts accounts={accounts} selected={accountIds} onChange={setSelected} disabled={pending || active} />
      <div className="inline-actions">
        {hasLinked && <PostForm className="inline-actions" onSubmit={(event) => {
          event.preventDefault();
          void submit("bulk");
        }}>
          <Button type="submit" disabled={!canStart || !selectedHasLinks}>
            {accountIds ? "Sync linked repositories for selected accounts" : "Sync all linked repositories"}
          </Button>
        </PostForm>}
        {hasConnections && <>
          <PostForm className="inline-actions" onSubmit={(event) => {
            event.preventDefault();
            void submit("connections");
          }}>
            <Button type="submit" variant="outline" disabled={!canStart}>
              Discover and sync {accountIds ? "selected accounts" : "all connections"}
            </Button>
          </PostForm>
          <PostForm className="inline-actions" onSubmit={(event) => {
            event.preventDefault();
            void submit("connections-full");
          }}>
            <Button type="submit" variant="outline" disabled={!canStart}
              title="Checks every repository and scans its files again, even when it has not changed.">
              Discover and thoroughly sync {accountIds ? "selected accounts" : "all connections"}
            </Button>
          </PostForm>
        </>}
      </div>
      <p role={showProgress ? "status" : undefined} aria-live="polite" aria-atomic="true"
        className={showProgress ? "my-3" : "sr-only"}>
        {showProgress && run && <>
          {run.status === "paused" && "Bulk sync paused. "}
          {run.status === "cancelled" && "Bulk sync cancelled. "}
          {run.phase === "discovery"
            ? <>{run.discovery.processed} of {run.discovery.total} connections checked.</>
            : <>{run.processed} of {run.total} repositories processed.</>}
          {run.current && !run.cancelRequested && <> Processing {run.current}.</>}
          {running && run.cancelRequested && " Cancelling after the current item."}
        </>}
      </p>
      {run && estimate.count > 0 && (running || run.status === "paused") &&
        <p>{estimate.count} remaining{estimate.seconds === null ? "" : `, about ${durationLabel(estimate.seconds)} left`}.</p>}
      {active && run && <div className="my-3 flex flex-col gap-2">
        {run.pauseReason && <p>{pauseMessages[run.pauseReason]}</p>}
        <div className="inline-actions">
          {run.status === "paused" && <>
            <PostForm onSubmit={(event) => { event.preventDefault(); void submit("resume"); }}>
              <Button type="submit" disabled={pending}>Resume bulk sync</Button>
            </PostForm>
            {run.pauseReason !== "local-error" && !error?.locked && <SyncRecovery failure={{ failureCode: "vault-locked" }} />}
          </>}
          <PostForm onSubmit={(event) => { event.preventDefault(); void submit("cancel"); }}>
            <Button type="submit" variant="outline" disabled={pending || run.cancelRequested}>Cancel bulk sync</Button>
          </PostForm>
        </div>
      </div>}
      {!visible && feedback}
      {summary.length > 0 && <>
        <ul className="record-list">
          {summary.map(result => <li key={result.repositoryId}>
            <Link href={`/repositories/${encodeURIComponent(result.repositoryId)}`}>{result.fullName}</Link>
            <strong>{syncLabels[result.status]}</strong><span>{result.message}</span>
            {result.status !== "complete" && result.linked &&
              <SyncRecovery failure={result} repositoryId={result.repositoryId} />}
          </li>)}
        </ul>
        <Pagination window={bulk.report} label="Bulk sync result pages" href={page => `${catalogueHref(query, cataloguePage, page)}#bulk-heading`} />
        {bulk.hasIncomplete && <PostForm onSubmit={(event) => {
          event.preventDefault();
          void submit("retry");
        }}><Button type="submit" variant="outline" disabled={!canStart}>
          Retry incomplete syncs{accountIds && " for selected accounts"}
        </Button></PostForm>}
      </>}
    </section>
  </>;
}
