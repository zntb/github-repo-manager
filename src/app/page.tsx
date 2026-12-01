import Link from "next/link";
import { filterCatalogue, groupCatalogue, readFilters, sortFields, type CatalogueEntry } from "@/lib/catalogue";
import { loadCatalogue } from "@/server/catalogue";
import { database } from "@/server/db";
import { bulkSummary } from "@/server/github/bulk";
import { BulkSync } from "./bulk-sync";

function RepositoryList({ entries }: { entries: CatalogueEntry[] }) {
  return (
    <table className="catalogue-table">
      <thead><tr><th scope="col">Repository</th><th scope="col">Stack</th><th scope="col">Visibility</th><th scope="col">GitHub access</th><th scope="col">Sync</th></tr></thead>
      <tbody>
        {entries.map(entry => (
          <tr key={entry.id}>
            <th scope="row"><Link href={`/repositories/${encodeURIComponent(entry.id)}`}>{entry.fullName}</Link></th>
            <td>{entry.primary}{entry.tags.length > 0 && <span className="table-tags">{entry.tags.join(", ")}</span>}</td>
            <td>{entry.visibility}</td><td>{entry.access}</td><td>{entry.syncStatus}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function CataloguePage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = readFilters(await searchParams);
  const catalogue = loadCatalogue();
  const entries = filterCatalogue(catalogue, filters);
  const accounts = new Map(catalogue.flatMap(entry => entry.accounts.map(account => [account.id, account.login] as const)));
  const owners = [...new Set(catalogue.map(entry => entry.owner))].sort();
  const stacks = [...new Set(catalogue.flatMap(entry => [entry.primary, ...entry.tags]))].sort();

  return (
    <>
      <div className="page-heading">
        <h1>Repository catalogue</h1>
        <Link className="button-link" href="/import">Import repositories</Link>
      </div>
      {catalogue.length === 0 ? (
        <section className="empty" aria-labelledby="catalogue-empty">
          <h2 id="catalogue-empty">No repositories yet</h2>
          <p>Imported repositories will appear here.</p>
        </section>
      ) : (
        <>
          <form action="/" method="get" className="catalogue-filters" aria-label="Filter repositories">
            <label>Search <input name="search" defaultValue={filters.search} placeholder="Repository or stack" maxLength={256} /></label>
            <label>Account <select name="account" defaultValue={filters.account}><option value="">All accounts</option>
              {[...accounts].sort((a, b) => a[1].localeCompare(b[1])).map(([id, login]) => <option key={id} value={id}>{login}</option>)}
            </select></label>
            <label>Owner <select name="owner" defaultValue={filters.owner}><option value="">All owners</option>
              {owners.map(owner => <option key={owner}>{owner}</option>)}
            </select></label>
            <label>Visibility <select name="visibility" defaultValue={filters.visibility}><option value="">All visibilities</option>
              {["public", "private", "internal"].map(value => <option key={value}>{value}</option>)}
            </select></label>
            <label>Stack <select name="stack" defaultValue={filters.stack}><option value="">All stacks</option>
              {stacks.map(value => <option key={value}>{value}</option>)}
            </select></label>
            <label>Sort by <select name="sort" defaultValue={filters.sort}>
              {Object.entries(sortFields).map(([field, label]) => <option key={field} value={field}>{label}</option>)}
            </select></label>
            <label>Direction <select name="direction" defaultValue={filters.direction}>
              <option value="asc">Ascending</option><option value="desc">Descending</option>
            </select></label>
            <div className="inline-actions"><label className="inline-label"><input name="group" type="checkbox" value="true" defaultChecked={filters.group} /> Group by primary stack</label>
              <button>Apply</button><Link href="/">Clear</Link>
            </div>
          </form>
          {entries.length === 0 ? <p role="status">No repositories match these filters.</p> : filters.group ? (
            [...groupCatalogue(entries)].map(([stack, rows]) => (
              <section className="table-wrap" aria-label={stack} key={stack}><h2>{stack}</h2><RepositoryList entries={rows} /></section>
            ))
          ) : <div className="table-wrap"><RepositoryList entries={entries} /></div>}
          <BulkSync linked={catalogue.filter(entry => entry.accounts.length > 0).map(entry => entry.id)} summary={bulkSummary(database())} />
        </>
      )}
    </>
  );
}
