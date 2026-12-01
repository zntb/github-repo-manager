import { connection } from "next/server";
import { database } from "@/server/db";
import { repositories } from "@/server/db/schema";

export default async function CataloguePage() {
  await connection();
  const entries = database().select({ id: repositories.id, fullName: repositories.fullName })
    .from(repositories).orderBy(repositories.fullName, repositories.id).all();

  return (
    <>
      <h1>Repository catalogue</h1>
      {entries.length === 0 ? (
        <section className="empty" aria-labelledby="catalogue-empty">
          <h2 id="catalogue-empty">No repositories yet</h2>
          <p>Imported repositories will appear here.</p>
        </section>
      ) : (
        <ul>{entries.map((entry) => <li key={entry.id}>{entry.fullName}</li>)}</ul>
      )}
    </>
  );
}
