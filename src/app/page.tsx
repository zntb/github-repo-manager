import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import Link from "next/link";
import { catalogueAccessLabels, catalogueHref, catalogueQuery, catalogueSyncLabels, filterCatalogue, freshnessLabels, groupCatalogue,
  readFilters, sortFields, type CatalogueEntry } from "@/lib/catalogue";
import { pageWindow, readPage } from "@/lib/pagination";
import { syncFailureCause } from "@/lib/sync";
import { loadCatalogue } from "@/server/catalogue";
import { savedCatalogueViews } from "@/server/catalogue-organization";
import { openPageDatabase } from "@/server/db";
import { eq } from "drizzle-orm";
import { accounts as githubAccounts, credentials } from "@/server/db/schema";
import { bulkState } from "@/server/github/bulk";
import { BulkSync } from "./bulk-sync";
import { SyncRecovery } from "./sync-recovery";
import { RelativeTime } from "./relative-time";
import { FavoriteToggle } from "./favorite-toggle";
import { SavedCatalogueViews } from "./saved-catalogue-views";
import { Pagination } from "./pagination";
import { DatabaseFailure } from "./recovery/database-failure";
import { updateNotice } from "@/server/db/update";
import { catalogueCheck } from "@/server/db/health";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Archive, Download, FileDown, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { Field, FieldGroup } from "@/components/ui/field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

function RepositoryList({ entries }: { entries: CatalogueEntry[] }) {
  return (
    <Table className="catalogue-table" aria-label="Repositories" role="table">
      <TableHeader role="rowgroup"><TableRow role="row"><TableHead scope="col">Repository</TableHead><TableHead scope="col">Stack</TableHead><TableHead scope="col">Visibility</TableHead><TableHead scope="col">GitHub access</TableHead><TableHead scope="col">Sync</TableHead></TableRow></TableHeader>
      <TableBody role="rowgroup">
        {entries.map(entry => (
          <TableRow key={entry.id} role="row">
            <th scope="row" role="rowheader">
              <div className="flex items-center gap-1">
                <FavoriteToggle id={entry.id} name={entry.fullName} favorite={entry.favorite} />
                <Link href={`/repositories/${encodeURIComponent(entry.id)}`}>{entry.fullName}</Link>
                {entry.archived && <Badge variant="outline">Archived</Badge>}
              </div>
              {entry.fork && <div className="table-tags">
                <Badge variant="secondary">Forked</Badge>
                {entry.forkParent && <> from <a href={entry.forkParent.webUrl} target="_blank" rel="noopener noreferrer">{entry.forkParent.fullName}</a></>}
              </div>}
              {entry.personalTags.length > 0 && <span className="table-tags">{entry.personalTags.join(", ")}</span>}
            </th>
            <TableCell role="cell"><span className="mobile-field" aria-hidden="true">Stack</span>{entry.primary}{entry.tags.length > 0 && <span className="table-tags">{entry.tags.join(", ")}</span>}</TableCell>
            <TableCell role="cell"><span className="mobile-field" aria-hidden="true">Visibility</span><Badge variant="outline">{entry.visibility}</Badge></TableCell>
            <TableCell role="cell"><span className="mobile-field" aria-hidden="true">GitHub access</span>{catalogueAccessLabels[entry.access]}</TableCell>
            <TableCell role="cell">
              <span className="mobile-field" aria-hidden="true">Sync</span>
              <Badge variant={entry.syncStatus === "complete" ? "default" : "secondary"}>{catalogueSyncLabels[entry.syncStatus]}</Badge>
              {entry.latestSync && <span className="table-tags">Last attempt <RelativeTime value={entry.latestSync.attemptedAt} /></span>}
              {entry.access !== "local" && entry.latestSync && entry.syncStatus !== "complete" &&
                <div className="table-tags"><span>{syncFailureCause(entry.latestSync.failureCode)} </span>
                  <SyncRecovery failure={entry.latestSync} repositoryId={entry.id} /></div>}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default async function CataloguePage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = readFilters(params);
  const query = catalogueQuery(filters);
  const { db, error } = openPageDatabase();
  if (error) return <DatabaseFailure error={error} />;
  const syncAccounts = db.selectDistinct({ id: githubAccounts.id, login: githubAccounts.login }).from(githubAccounts)
    .innerJoin(credentials, eq(credentials.accountId, githubAccounts.id)).orderBy(githubAccounts.login).all();
  const catalogue = loadCatalogue();
  const entries = filterCatalogue(catalogue, filters);
  const page = pageWindow(readPage(params.page), entries.length);
  const reportPage = readPage(params.report);
  const bulk = bulkState(db, reportPage);
  const ordered = filters.group ? Array.from(groupCatalogue(entries).values()).flat() : entries;
  const visibleEntries = ordered.slice(page.offset, page.offset + page.size);
  const visibleRetries = visibleEntries.filter(entry => entry.access !== "local" &&
    (entry.syncStatus === "partial" || entry.syncStatus === "failed" || entry.syncStatus === "deferred"))
    .map(entry => ({ id: entry.id, accountIds: entry.accounts.map(account => account.id) }));
  const viewHref = filters.attention ? "/?view=attention" : filters.favorites ? "/?favorites=true" : "/";
  const accounts = new Map(catalogue.flatMap(entry => entry.accounts.map(account => [account.id, account.login] as const)));
  const linkedAccountIds = [...accounts.keys()];
  if (filters.account && !accounts.has(filters.account)) accounts.set(filters.account, "Unavailable account");
  function options(values: string[], selected: string) {
    return [...new Set(selected ? [...values, selected] : values)].sort();
  }
  const owners = options(catalogue.map(entry => entry.owner), filters.owner);
  const stacks = options(catalogue.flatMap(entry => [entry.primary, ...entry.tags]), filters.stack);
  const personalTags = options(catalogue.flatMap(entry => entry.personalTags), filters.personalTag);
  const views = savedCatalogueViews(db);
  const exportHref = `/api/export?format=csv${query ? `&${query}` : ""}`;
  const update = updateNotice();
  const check = catalogueCheck();

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Repository catalogue</h1>
          <p>Browse your GitHub repositories and keep setup details in one place.</p>
        </div>
        <div className="inline-actions">
          {catalogue.length > 0 && <a data-slot="button" className={buttonVariants({ variant: "outline", size: "lg" })}
            href={exportHref} download><FileDown data-icon="inline-start" />Export CSV</a>}
          <Link data-slot="button" className={buttonVariants({ size: "lg" })} href="/import"><Download data-icon="inline-start" />Import repositories</Link>
        </div>
      </div>
      {check && !check.ok && <Alert variant="destructive">
        <AlertTitle>The catalogue failed the quick integrity check</AlertTitle>
        <AlertDescription>
          <p>{check.detail} Create a backup and restore from a verified copy before you keep working.</p>
          <p><Link href="/recovery">Open recovery</Link></p>
        </AlertDescription>
      </Alert>}
      {update && <Alert variant={update.backup ? "default" : "destructive"}>
        <AlertTitle>{update.backup ? "The catalogue was updated" : "The update ran without a backup"}</AlertTitle>
        <AlertDescription>
          {update.backup
            ? <p>A verified backup was saved before this update: <code>{update.backup}</code>. <Link href="/recovery">Open recovery</Link></p>
            : <p>{update.error}</p>}
        </AlertDescription>
      </Alert>}
      {(catalogue.length > 0 || views.length > 0) && <SavedCatalogueViews views={views} query={query} />}
      {catalogue.length === 0 ? (
        <>
          <section className="empty" aria-labelledby="catalogue-empty">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon"><Archive aria-hidden="true" /></EmptyMedia>
                <h2 id="catalogue-empty">No repositories yet</h2>
                <EmptyDescription>Import from a connected GitHub account to start your catalogue.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </section>
          <section className="panel start-guide" aria-labelledby="start-guide-heading">
            <h2 id="start-guide-heading">Get started in three steps</h2>
            <ol className="start-steps">
              <li><strong>Set up the vault</strong>
                <p>Choose a passphrase. The app keeps GitHub tokens encrypted in the vault.</p>
                <Link href="/vault">Open Vault</Link></li>
              <li><strong>Add a fine-grained token</strong>
                <p>Create a token with Contents read-only and select the resource owner, then save it in Connections.</p>
                <Link href="/connections">Open Connections</Link></li>
              <li><strong>Import repositories</strong>
                <p>Select the repositories the token can reach and add them to the catalogue.</p>
                <Link href="/import">Open Import</Link></li>
            </ol>
          </section>
        </>
      ) : (
        <>
          <nav className="detail-nav" aria-label="Catalogue views">
            <Link href="/" aria-current={!filters.attention && !filters.favorites ? "page" : undefined}>All repositories</Link>
            <Link href="/?favorites=true" aria-current={!filters.attention && filters.favorites ? "page" : undefined}>Favorites</Link>
            <Link href="/?view=attention" aria-current={filters.attention ? "page" : undefined}>Needs attention</Link>
          </nav>
          <form key={JSON.stringify(filters)} action="/" method="get" className="catalogue-filters" aria-label="Filter repositories">
            {filters.attention && <input type="hidden" name="view" value="attention" />}
            <FieldGroup className="filter-fields">
            <Field className="search-field"><label htmlFor="catalogue-search">Search</label><Input id="catalogue-search" name="search" defaultValue={filters.search} placeholder="Repository, fork source, stack, tag, or note" maxLength={256} aria-keyshortcuts="/" /></Field>
            <label>Account <NativeSelect name="account" defaultValue={filters.account}><option value="">All accounts</option>
              {[...accounts].sort((a, b) => a[1].localeCompare(b[1])).map(([id, login]) => <option key={id} value={id}>{login}</option>)}
            </NativeSelect></label>
            <label>Owner <NativeSelect name="owner" defaultValue={filters.owner}><option value="">All owners</option>
              {owners.map(owner => <option key={owner}>{owner}</option>)}
            </NativeSelect></label>
            <label>Visibility <NativeSelect name="visibility" defaultValue={filters.visibility}><option value="">All visibilities</option>
              {["public", "private", "internal"].map(value => <option key={value}>{value}</option>)}
            </NativeSelect></label>
            <label>Stack <NativeSelect name="stack" defaultValue={filters.stack}><option value="">All stacks</option>
              {stacks.map(value => <option key={value}>{value}</option>)}
            </NativeSelect></label>
            {personalTags.length > 0 && <label>Personal tag <NativeSelect name="tag" defaultValue={filters.personalTag}><option value="">All personal tags</option>
              {personalTags.map(value => <option key={value}>{value}</option>)}
            </NativeSelect></label>}
            <label>Sync status <NativeSelect name="sync" defaultValue={filters.sync}><option value="">All statuses</option>
              {Object.entries(catalogueSyncLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect></label>
            <label>GitHub access <NativeSelect name="access" defaultValue={filters.access}><option value="">All access states</option>
              {Object.entries(catalogueAccessLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect></label>
            <label>Last complete sync <NativeSelect name="freshness" defaultValue={filters.freshness}><option value="">Any time</option>
              {Object.entries(freshnessLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect></label>
            <label>Sort by <NativeSelect name="sort" defaultValue={filters.sort}>
              {Object.entries(sortFields).map(([field, label]) => <option key={field} value={field}>{label}</option>)}
            </NativeSelect></label>
            <label>Direction <NativeSelect name="direction" defaultValue={filters.direction}>
              <option value="asc">Ascending</option><option value="desc">Descending</option>
            </NativeSelect></label>
            </FieldGroup>
            <div className="filter-actions"><div className="inline-actions">
              <label className="inline-label"><input name="group" type="checkbox" value="true" defaultChecked={filters.group} /> Group by primary stack</label>
              <label className="inline-label"><input name="favorites" type="checkbox" value="true" defaultChecked={filters.favorites} /> Favorites only</label>
              <label className="inline-label"><input name="forked" type="checkbox" value="true" defaultChecked={filters.forked} /> Forks only</label>
              <label className="inline-label"><input name="compact" type="checkbox" value="true" defaultChecked={filters.compact} /> Compact rows</label>
            </div>
              <div className="inline-actions"><Link href={viewHref} data-slot="button" className={buttonVariants({ variant: "ghost" })}>Clear</Link><Button type="submit"><Search data-icon="inline-start" />Apply</Button></div>
            </div>
          </form>
          <p className="result-count" role="status">{entries.length} of {catalogue.length} {catalogue.length === 1 ? "repository" : "repositories"}</p>
        </>
      )}
      <BulkSync key={reportPage} accounts={syncAccounts} linkedAccountIds={linkedAccountIds}
        initial={bulk} visibleRetries={visibleRetries} query={query} cataloguePage={page.page} reportPage={reportPage}>
        {catalogue.length > 0 && (entries.length === 0 ? <Empty className="empty"><EmptyDescription>{filters.attention
            ? "No repositories needing attention match these filters."
            : "No repositories match these filters."}</EmptyDescription></Empty> : filters.group ? (
            [...groupCatalogue(visibleEntries)].map(([stack, rows]) => (
              <section className={filters.compact ? "table-wrap compact" : "table-wrap"} aria-label={stack} key={stack}>
                <h2>{stack}</h2><RepositoryList entries={rows} /></section>
            ))
          ) : <div className={filters.compact ? "table-wrap compact" : "table-wrap"}><RepositoryList entries={visibleEntries} /></div>)}
        <Pagination window={page} label="Catalogue pages" href={next => catalogueHref(query, next, bulk.report.page)} />
      </BulkSync>
    </>
  );
}
