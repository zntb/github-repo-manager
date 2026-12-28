"use client";

import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { retrySelection, syncLabels, type BulkState, type BulkRun, type UnavailableRepository } from "@/lib/sync";
import { syncSelection, type SyncAccount } from "@/lib/sync-selection";
import { durationLabel } from "@/lib/relative-time";
import { LocalApiError, localApi } from "./client-http";
import { PostForm } from "./post-form";
import { ConfirmDialog } from "./confirm-dialog";
import { SyncRecovery } from "./sync-recovery";
import { useVaultActivity } from "./vault-session";
import { RepositoryLink } from "./repository-link";
import { LocalTime } from "./local-time";
import { SyncAccounts } from "./sync-accounts";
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

export function BulkSync({ accounts, filteredAccountId, initial, visibleRetries, query, cataloguePage, reportPage, latest, children }: {
  accounts: SyncAccount[];
  filteredAccountId: string;
  initial: BulkState;
  visibleRetries: Array<{ id: string; accountIds: string[] }>;
  query: string;
  cataloguePage: number;
  reportPage: number;
  latest: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const params = new URLSearchParams();
  if (reportPage > 1) params.set("report", String(reportPage));
  if (latest) params.set("results", "latest");
  const endpoint = params.size ? `/api/sync?${params}` : "/api/sync";
  const [reportEndpoint, setReportEndpoint] = useState(endpoint);
  const [bulk, setBulk] = useState(initial);
  // Keep the account selection when paging or switching views.
  if (reportEndpoint !== endpoint) {
    setReportEndpoint(endpoint);
    setBulk(initial);
  }
  const [pollFailures, setPollFailures] = useState(0);
  const staleProgress = pollFailures >= 3;
  const [pending, setPending] = useState(false);
  const [removing, setRemoving] = useState<UnavailableRepository>();
  const [removed, setRemoved] = useState("");
  const [selected, setSelected] = useState<string[] | undefined>(() => {
    const saved = initial.run?.accountIds;
    if (!saved || (initial.run?.status === "completed" && !initial.retries.some(option => saved.includes(option.accountId)))) return;
    if (saved.length !== accounts.length || !accounts.every(account => saved.includes(account.id))) return saved;
  });
  const [error, setError] = useState<{ message: string; locked: boolean; visible: boolean; removal?: boolean; stale?: boolean }>();
  const { run, summary, report } = bulk;
  const running = run?.status === "running";
  useVaultActivity(running, "bulk");
  const active = running || run?.status === "paused";
  const accountIds = active ? run.accountIds ?? undefined : selected;
  const selection = syncSelection(accounts, accountIds);
  const retries = retrySelection(bulk.retries, selection.accounts.map(account => account.id));
  const runAccounts = run?.logins?.map(login => `@${login}`) ?? run?.accountIds?.map(id => {
    const account = accounts.find(item => item.id === id);
    return account ? `@${account.login}` : "a disconnected account";
  });
  const logins = selection.accounts.map(account => `@${account.login}`).join(", ");
  const filtered = accounts.find(account => account.id === filteredAccountId);
  const differs = filtered && (selection.accounts.length !== 1 || selection.accounts[0].id !== filtered.id);
  const hasConnections = accounts.length > 0;
  const hasLinked = accounts.some(account => account.repositoryIds.length > 0);
  const canStart = !pending && !active && !selection.missing && selection.accounts.length > 0;
  const retryIds = visibleRetries.filter(entry => !accountIds || entry.accountIds.some(id => accountIds.includes(id)))
    .map(entry => entry.id);
  const showProgress = active || run?.status === "cancelled";
  const visible = error ? error.visible : run?.mode === "visible";
  const shouldWatch = hasConnections || active || summary.length > 0;
  const lastRefresh = useRef(initial.run);
  const sample = useRef<{ id: string; at: number; processed: number } | null>(null);
  const [estimate, setEstimate] = useState<{ count: number; seconds: number | null }>({ count: 0, seconds: null });
  const panel = useRef<HTMLElement>(null);
  const visibleFeedback = useRef<HTMLDivElement>(null);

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
        const updated = await localApi<BulkState>(endpoint, undefined, AbortSignal.timeout(10_000));
        if (!stopped) {
          setPollFailures(0);
          setBulk(updated);
          setEstimate(measure(updated));
        }
      } catch {
        if (!stopped) {
          sample.current = null;
          setPollFailures(count => Math.min(count + 1, 3));
        }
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

  function chooseAccounts(ids?: string[]) {
    if (error?.stale) setError(undefined);
    setSelected(ids);
  }

  async function submit(action: "bulk" | "connections" | "connections-full" | "resume" | "cancel" | "retry", ids?: string[], scoped = false) {
    (scoped ? visibleFeedback : panel).current?.focus();
    setPending(true);
    setError(undefined);
    setRemoved("");
    try {
      const updated = await localApi<BulkState>("/api/sync", {
        accountIds: action === "cancel" || action === "resume" ? undefined : accountIds,
        preview: action === "cancel" || action === "resume" ? undefined : selection.accounts.map(account => account.version),
        action, ids, visible: scoped || undefined, runId: action === "cancel" || action === "resume" ? run?.id : undefined,
      });
      setPollFailures(0);
      setBulk(updated);
      setEstimate(measure(updated));
      if (latest || reportPage > 1) router.replace(catalogueHref(query, cataloguePage), { scroll: false });
    } catch (error) {
      const stale = error instanceof LocalApiError && error.code === "stale";
      if (stale) {
        if (action !== "resume") setSelected([]);
        router.refresh();
      }
      setError({ message: error instanceof Error ? error.message : "The bulk sync failed.",
        locked: error instanceof LocalApiError && error.status === 423, visible: scoped, stale });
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
        {visible && runAccounts && <p>Sync requested for {runAccounts.join(", ")}.</p>}
        {removed && <p>{removed}</p>}
        <p>{run.completed} of {run.total} repositories synced successfully.</p>
        {(run.mode === "connections" || run.mode === "connections-full") &&
          <p>New repositories added to the catalogue: {run.discovery.added}.</p>}
        {run.unavailable.length > 0 && <>
          <p>GitHub could not find the following repositories with any linked credential. They may have been deleted, moved, or made private. Check access before removing local data.</p>
          {run.unavailable.map(repo => <div key={repo.repositoryId} className="inline-actions my-2">
            <RepositoryLink bulk id={repo.repositoryId} anchor="repository-credentials">{repo.fullName}</RepositoryLink>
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
      <AlertTitle>{error.removal ? "Local removal failed" : error.stale ? "Review sync selection" : "Bulk sync failed"}</AlertTitle>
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
    }}>
      <p className="mb-1 text-sm text-muted-foreground">Selected for retries · {logins}</p>
      <Button type="submit" variant="outline" disabled={!canStart}>
        Retry visible incomplete syncs ({retryIds.length}){accountIds && " for selected accounts"}
      </Button>
    </PostForm>}
    {(visible || visibleRetries.length > 0) && <div ref={visibleFeedback} tabIndex={-1}
      aria-label="Visible sync status" className={visible ? "mb-3" : undefined}>{visible && feedback}</div>}
    {children}
    <section ref={panel} className="panel bulk-panel" aria-labelledby="bulk-heading" tabIndex={0}>
      <div className="section-heading">
        <h2 id="bulk-heading">Bulk sync</h2>
        {hasConnections && <Link href="/vault">Vault</Link>}
      </div>
      <SyncAccounts accounts={accounts} selected={accountIds && selection.accounts.map(account => account.id)}
        onChange={chooseAccounts} disabled={pending || active} showSingle />
      {selection.missing && <p role="alert">An account is no longer connected. {active
        ? "Reconnect it before resuming or cancel this run." : "Review the accounts and select again."}</p>}
      {hasConnections && <div role="group" aria-label="Sync selection" aria-live="polite" aria-atomic="true"
        className="mb-3 grid gap-1 rounded-lg bg-muted px-3 py-2 text-sm">
        <strong>{selection.accounts.length} {selection.accounts.length === 1 ? "account" : "accounts"} ·{" "}
          {selection.credentials} {selection.credentials === 1 ? "credential" : "credentials"} ·{" "}
          {selection.repositories} linked {selection.repositories === 1 ? "repository" : "repositories"}</strong>
        {logins && <p>{logins}</p>}
        <p className="text-muted-foreground">Discovery may add more repositories.</p>
        {differs && !active && <div className="inline-actions">
          <span>The catalogue is filtered to @{filtered.login}.</span>
          <Button type="button" size="sm" variant="outline" disabled={pending}
            onClick={() => chooseAccounts([filtered.id])}>Use filtered account</Button>
        </div>}
        {filteredAccountId && !filtered && <p>The filtered account is no longer connected.</p>}
      </div>}
      <div className="inline-actions">
        {hasLinked && <PostForm className="inline-actions" onSubmit={(event) => {
          event.preventDefault();
          void submit("bulk");
        }}>
          <Button type="submit" disabled={!canStart || !selection.repositories}>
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
      {run && <div className="mt-4 grid gap-1 text-sm">
        <h3 className="font-semibold">Latest bulk run</h3>
        <p>Sync requested for {runAccounts?.join(", ") ?? "all accounts"}.</p>
        <p className="text-muted-foreground">{run.startedAt
          ? <>Started <LocalTime value={run.startedAt} /></> : "Start time unavailable for this older run."}</p>
      </div>}
      {staleProgress && <Alert variant="destructive" className="my-3">
        <AlertTitle>Sync progress is stale</AlertTitle>
        <AlertDescription>Lost contact with the local server. Showing the last known status while reconnecting.
          The sync may still be running.</AlertDescription>
      </Alert>}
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
      {!staleProgress && run && estimate.count > 0 && (running || run.status === "paused") &&
        <p>{estimate.count} remaining{estimate.seconds === null ? "" : `, about ${durationLabel(estimate.seconds)} left`}.</p>}
      {active && run && <div className="my-3 flex flex-col gap-2">
        {run.pauseReason && <p>{pauseMessages[run.pauseReason]}</p>}
        <div className="inline-actions">
          {run.status === "paused" && <>
            <PostForm onSubmit={(event) => { event.preventDefault(); void submit("resume"); }}>
              <Button type="submit" disabled={pending || selection.missing}>Resume bulk sync</Button>
            </PostForm>
            {run.pauseReason !== "local-error" && !error?.locked && <SyncRecovery failure={{ failureCode: "vault-locked" }} />}
          </>}
          <PostForm onSubmit={(event) => { event.preventDefault(); void submit("cancel"); }}>
            <Button type="submit" variant="outline" disabled={pending || run.cancelRequested}>Cancel bulk sync</Button>
          </PostForm>
        </div>
      </div>}
      {!visible && feedback}
      {(run || summary.length > 0) && <>
        <nav className="inline-actions mt-4" aria-label="Bulk sync results">
          {[false, true].map(showLatest => {
            const current = report.latest === showLatest;
            return !showLatest && !run ? null : <Link key={String(showLatest)} scroll={false}
              className={buttonVariants({ variant: current ? "default" : "outline", size: "sm" })}
              aria-current={current ? "page" : undefined} href={catalogueHref(query, cataloguePage, 1, showLatest)}>
              {showLatest ? "Latest per repository" : "This run"}
            </Link>;
          })}
        </nav>
        <p className="my-2 text-sm text-muted-foreground">{report.latest
          ? "Most recent bulk result for each repository across all accounts."
          : "Only repositories processed in the latest run."}</p>
        <dl aria-label="Result counts" className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-muted px-3 py-2 text-sm">
          {Object.entries(report.counts).map(([label, count]) => <div key={label} className="flex gap-1">
            <dt className="capitalize">{label}</dt><dd className="font-semibold tabular-nums">{count}</dd>
          </div>)}
        </dl>
        {!summary.length && <p className="mt-3 text-sm">No repository results yet.</p>}
        <ul className="record-list">
          {summary.map(result => <li key={result.repositoryId}>
            <RepositoryLink bulk id={result.repositoryId}>{result.fullName}</RepositoryLink>
            <strong>{syncLabels[result.status]}</strong><span>{result.message}</span>
            {report.latest && <span>Attempted <LocalTime value={result.attemptedAt} /></span>}
            {result.status !== "complete" && result.linked &&
              <SyncRecovery bulk failure={result} repositoryId={result.repositoryId} />}
          </li>)}
        </ul>
        <Pagination window={report} label="Bulk sync result pages" href={page => `${catalogueHref(query, cataloguePage, page, latest)}#bulk-heading`} />
        {bulk.retries.length > 0 && <PostForm onSubmit={(event) => {
          event.preventDefault();
          void submit("retry");
        }}>
          <p className="mb-2 text-sm">Retry the latest incomplete bulk results for the selected accounts across all pages.</p>
          {retries.next && <p className="mb-2 text-sm">{retries.waiting} waiting · Next eligible retry <LocalTime value={retries.next} /></p>}
          <Button type="submit" variant="outline" disabled={!canStart || staleProgress || !retries.ready.size}>
            Retry eligible now ({retries.ready.size})
          </Button>
        </PostForm>}
      </>}
    </section>
  </>;
}
