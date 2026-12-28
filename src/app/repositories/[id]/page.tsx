import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { catalogueAccessLabels } from "@/lib/catalogue";
import { Badge } from "@/components/ui/badge";
import { isAmbiguousAccess } from "@/lib/sync";
import { loadCatalogue } from "@/server/catalogue";
import { openPageDatabase } from "@/server/db";
import { linkedCredentials } from "@/server/github/credentials";
import { detectorVersion } from "@/server/github/detector";
import { repositorySyncRecords } from "@/server/github/sync";
import { repositoryNotes } from "@/server/repository-local";
import { repositorySetup } from "@/server/setup";
import { vaultIsUnlocked } from "@/server/vault/unlocked";
import { stackRecords } from "@/server/stack";
import { RemoveRepository, RepositoryNotes } from "./notes";
import { RepositoryCredentials } from "./credentials";
import { RepositorySetup } from "./setup";
import { RepositoryStack } from "./stack";
import { SyncRepository } from "./sync";
import { PersonalTags } from "./personal-tags";
import { DatabaseFailure } from "../../recovery/database-failure";
import { RelativeTime } from "../../relative-time";

function LocalDate({ value, fallback = "Unavailable" }: { value?: string | null; fallback?: string }) {
  if (!value) return fallback;
  const date = new Date(value);
  return <time dateTime={value}>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)}</time>;
}

export default async function RepositoryPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  await connection();
  const { db, error } = openPageDatabase();
  if (error) return <DatabaseFailure error={error} />;
  const { id } = await params;
  const [repository] = loadCatalogue(id);
  if (!repository) notFound();
  const requested = (await searchParams).section;
  const section = requested === "notes" || requested === "setup" || requested === "stack" ? requested : "overview";
  const stacks = section === "stack" ? stackRecords(id) : undefined;
  const unlocked = section === "setup" ? await vaultIsUnlocked() : false;
  const detected = stacks?.detected.get(id);
  const [sync] = repositorySyncRecords(db, id);
  const links = section === "overview" ? linkedCredentials(id) : [];
  const reviewAccess = repository.access === "review" || isAmbiguousAccess(repository.latestSync?.failureCode);

  return (
    <>
      <div className="page-heading">
        <h1>{repository.fullName}</h1>
        <a href={repository.webUrl} target="_blank" rel="noopener noreferrer">Open on GitHub</a>
      </div>
      <nav className="detail-nav" aria-label="Repository sections">
        <Link href={`/repositories/${id}`} aria-current={section === "overview" ? "page" : undefined}>Overview</Link>
        <Link href={`/repositories/${id}?section=stack`} aria-current={section === "stack" ? "page" : undefined}>Stack</Link>
        <Link href={`/repositories/${id}?section=notes`} aria-current={section === "notes" ? "page" : undefined}>Notes</Link>
        <Link href={`/repositories/${id}?section=setup`} aria-current={section === "setup" ? "page" : undefined}>Setup &amp; Environment</Link>
      </nav>
      {section === "notes" ? <RepositoryNotes repositoryId={id} notes={repositoryNotes(id)} /> :
      section === "stack" ? <RepositoryStack repositoryId={id} detected={detected} overrides={stacks?.overrides.get(id)}
        lastScan={sync?.status === "partial" && sync.commitState === "current" ? sync.message : undefined}
        stale={Boolean(detected && sync && (sync.commitState === "stale" || detected.sourceSha !== sync.commitSha ||
          detected.version !== detectorVersion))} /> :
      section === "setup" ? <RepositorySetup repositoryId={id} profiles={repositorySetup(id, db, unlocked)} unlocked={unlocked} /> : <>
      <section className="panel" aria-labelledby="overview-heading">
        <h2 id="overview-heading">Overview</h2>
        {repository.description && <p>{repository.description}</p>}
        <dl className="facts">
          <div><dt>Visibility</dt><dd>{repository.visibility}{repository.archived && <> <Badge variant="outline">Archived</Badge></>}</dd></div>
          {repository.fork && <div><dt>Fork</dt><dd>Forked{repository.forkParent && <> from <a href={repository.forkParent.webUrl} target="_blank" rel="noopener noreferrer">{repository.forkParent.fullName}</a></>}</dd></div>}
          <div><dt>GitHub access</dt><dd>{catalogueAccessLabels[repository.access]}</dd></div>
          <div><dt>Default branch</dt><dd>{repository.defaultBranch || "Unavailable"}</dd></div>
          <div><dt>Created on GitHub</dt><dd><LocalDate value={repository.githubCreatedAt} /></dd></div>
          <div><dt>Modified on GitHub</dt><dd><LocalDate value={repository.githubUpdatedAt} /></dd></div>
          <div><dt>Last pushed on GitHub</dt><dd><LocalDate value={repository.githubPushedAt} /></dd></div>
          <div><dt>Latest default-branch commit</dt><dd>{sync?.commitSha && sync.commitUrl ?
            <><a href={sync.commitUrl} rel="noreferrer"><code>{sync.commitSha.slice(0, 7)}</code></a> {sync.commitSubject}
              {sync.commitState === "stale" && <span> · stale snapshot</span>}</> :
            sync?.commitState === "empty" ? "Repository is empty" : "Unavailable"}</dd></div>
          <div><dt>Latest default-branch commit date</dt><dd><LocalDate value={sync?.commitDate} /></dd></div>
          <div><dt>Last local edit</dt><dd><LocalDate value={repository.localEditedAt} fallback="Never edited" /></dd></div>
          <div><dt>Last sync attempt</dt><dd><RelativeTime value={sync?.attemptedAt} fallback="Never synced" /></dd></div>
          <div><dt>Last complete sync</dt><dd><RelativeTime value={sync?.completedAt} fallback="Never synced" /></dd></div>
        </dl>
      </section>
      <SyncRepository repositoryId={id} accounts={repository.accounts} latest={repository.latestSync} />
      <PersonalTags id={id} tags={repository.personalTags} />
      <RepositoryCredentials repositoryId={id} links={links} accessReviewUrl={reviewAccess ? repository.webUrl : undefined} />
      <RemoveRepository repositoryId={id} fullName={repository.fullName} revision={repository.localRevision} />
      </>}
    </>
  );
}
