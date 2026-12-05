import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import Link from "next/link";
import { catalogueAccessLabels, catalogueSyncLabels, filterCatalogue, freshnessLabels, groupCatalogue,
  readFilters, sortFields, type CatalogueEntry } from "@/lib/catalogue";
import { loadCatalogue } from "@/server/catalogue";
import { openPageDatabase } from "@/server/db";
import { credentials } from "@/server/db/schema";
import { bulkState } from "@/server/github/bulk";
import { BulkSync } from "./bulk-sync";
import { SyncRecovery } from "./sync-recovery";
import { DatabaseFailure } from "./recovery/database-failure";
import { Archive, Download, Search } from "lucide-react";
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
            <th scope="row" role="rowheader"><Link href={`/repositories/${encodeURIComponent(entry.id)}`}>{entry.fullName}</Link></th>
            <TableCell role="cell"><span className="mobile-field" aria-hidden="true">Stack</span>{entry.primary}{entry.tags.length > 0 && <span className="table-tags">{entry.tags.join(", ")}</span>}</TableCell>
            <TableCell role="cell"><span className="mobile-field" aria-hidden="true">Visibility</span><Badge variant="outline">{entry.visibility}</Badge></TableCell>
            <TableCell role="cell"><span className="mobile-field" aria-hidden="true">GitHub access</span>{catalogueAccessLabels[entry.access]}</TableCell>
            <TableCell role="cell">
              <span className="mobile-field" aria-hidden="true">Sync</span>
              <Badge variant={entry.syncStatus === "complete" ? "default" : "secondary"}>{catalogueSyncLabels[entry.syncStatus]}</Badge>
              {entry.access !== "local" && entry.latestSync && entry.syncStatus !== "complete" &&
                <div className="table-tags"><SyncRecovery failure={entry.latestSync} repositoryId={entry.id} /></div>}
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
  const filters = readFilters(await searchParams);
  const { db, error } = openPageDatabase();
  if (error) return <DatabaseFailure error={error} />;
  const hasConnections = Boolean(db.select({ id: credentials.id }).from(credentials).limit(1).get());
  const catalogue = loadCatalogue();
  const entries = filterCatalogue(catalogue, filters);
  const visibleRetries = entries.filter(entry => entry.access !== "local" &&
    (entry.syncStatus === "partial" || entry.syncStatus === "failed" || entry.syncStatus === "deferred"))
    .map(entry => entry.id);
  const viewHref = filters.attention ? "/?view=attention" : "/";
  const accounts = new Map(catalogue.flatMap(entry => entry.accounts.map(account => [account.id, account.login] as const)));
  const owners = [...new Set(catalogue.map(entry => entry.owner))].sort();
  const stacks = [...new Set(catalogue.flatMap(entry => [entry.primary, ...entry.tags]))].sort();

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Repository catalogue</h1>
          <p>Browse your GitHub repositories and keep setup details in one place.</p>
        </div>
        <Link data-slot="button" className={buttonVariants({ size: "lg" })} href="/import"><Download data-icon="inline-start" />Import repositories</Link>
      </div>
      {catalogue.length === 0 ? (
        <section className="empty" aria-labelledby="catalogue-empty">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><Archive aria-hidden="true" /></EmptyMedia>
              <h2 id="catalogue-empty">No repositories yet</h2>
              <EmptyDescription>Import from a connected GitHub account to start your catalogue.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </section>
      ) : (
        <>
          <nav className="detail-nav" aria-label="Catalogue views">
            <Link href="/" aria-current={!filters.attention ? "page" : undefined}>All repositories</Link>
            <Link href="/?view=attention" aria-current={filters.attention ? "page" : undefined}>Needs attention</Link>
          </nav>
          <form key={JSON.stringify(filters)} action="/" method="get" className="catalogue-filters" aria-label="Filter repositories">
            {filters.attention && <input type="hidden" name="view" value="attention" />}
            <FieldGroup className="filter-fields">
            <Field className="search-field"><label htmlFor="catalogue-search">Search</label><Input id="catalogue-search" name="search" defaultValue={filters.search} placeholder="Repository or stack" maxLength={256} /></Field>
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
            <div className="filter-actions"><label className="inline-label"><input name="group" type="checkbox" value="true" defaultChecked={filters.group} /> Group by primary stack</label>
              <div className="inline-actions"><Link href={viewHref} data-slot="button" className={buttonVariants({ variant: "ghost" })}>Clear</Link><Button type="submit"><Search data-icon="inline-start" />Apply</Button></div>
            </div>
          </form>
          <p className="result-count" role="status">{entries.length} of {catalogue.length} {catalogue.length === 1 ? "repository" : "repositories"}</p>
        </>
      )}
      <BulkSync hasConnections={hasConnections} linked={catalogue.filter(entry => entry.accounts.length > 0).map(entry => entry.id)}
        initial={bulkState(db)} visibleRetries={visibleRetries}>
        {catalogue.length > 0 && (entries.length === 0 ? <Empty className="empty"><EmptyDescription>{filters.attention
            ? "No repositories needing attention match these filters."
            : "No repositories match these filters."}</EmptyDescription></Empty> : filters.group ? (
            [...groupCatalogue(entries)].map(([stack, rows]) => (
              <section className="table-wrap" aria-label={stack} key={stack}><h2>{stack}</h2><RepositoryList entries={rows} /></section>
            ))
          ) : <div className="table-wrap"><RepositoryList entries={entries} /></div>)}
      </BulkSync>
    </>
  );
}
