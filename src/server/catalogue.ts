import "server-only";
import { eq } from "drizzle-orm";
import type { CatalogueEntry } from "../lib/catalogue";
import { effectiveStack } from "../lib/stack";
import { database } from "./db";
import { accounts, bulkResults, credentials, notes, repositories, repositoryCredentials, repositoryOrganization } from "./db/schema";
import { stackRecords } from "./stack";
import { repositorySyncRecords } from "./github/sync";

export function loadCatalogue(id?: string): CatalogueEntry[] {
  const db = database();
  const rows = db.select({ repository: repositories, organization: repositoryOrganization }).from(repositories)
    .leftJoin(repositoryOrganization, eq(repositories.id, repositoryOrganization.repositoryId))
    .where(id === undefined ? undefined : eq(repositories.id, id)).all();
  const stacks = stackRecords(id, db);
  const history = new Map(repositorySyncRecords(db, id).map(row => [row.repositoryId, row]));
  const bulk = new Map(db.select().from(bulkResults)
    .where(id === undefined ? undefined : eq(bulkResults.repositoryId, id)).all()
    .map(row => [row.repositoryId, row]));
  const links = db.select({ repo: repositoryCredentials.repositoryId, account: accounts.id,
    login: accounts.login, access: repositoryCredentials.access }).from(repositoryCredentials)
    .innerJoin(credentials, eq(credentials.id, repositoryCredentials.credentialId))
    .innerJoin(accounts, eq(accounts.id, credentials.accountId))
    .where(id === undefined ? undefined : eq(repositoryCredentials.repositoryId, id)).all();
  const byRepository = new Map<string, typeof links>();
  for (const link of links) {
    const repositoryLinks = byRepository.get(link.repo);
    if (repositoryLinks) repositoryLinks.push(link);
    else byRepository.set(link.repo, [link]);
  }
  const noteText = new Map<string, string[]>();
  for (const note of db.select({ repositoryId: notes.repositoryId, title: notes.title, body: notes.body })
    .from(notes).where(id === undefined ? undefined : eq(notes.repositoryId, id)).all()) {
    const text = `${note.title}\n${note.body}`;
    const collected = noteText.get(note.repositoryId);
    if (collected) collected.push(text);
    else noteText.set(note.repositoryId, [text]);
  }
  return rows.map(({ repository: row, organization }) => {
    const linked = byRepository.get(row.id) ?? [];
    const sync = history.get(row.id);
    const bulkResult = bulk.get(row.id);
    const latest = bulkResult && (!sync || bulkResult.attemptedAt > sync.attemptedAt) ? bulkResult : sync;
    let access: CatalogueEntry["access"] = "local";
    if (linked.some(link => link.access === "available")) access = "observed";
    else if (linked.length) access = sync?.failureCode === "access-review" &&
      linked.every(link => link.access === "unavailable") ? "review" : "unconfirmed";
    return {
      ...row,
      favorite: organization?.favorite ?? false,
      personalTags: organization?.personalTags ?? [],
      ...effectiveStack(stacks.detected.get(row.id), stacks.overrides.get(row.id)),
      access,
      syncStatus: latest?.status ?? "never",
      latestSync: latest && {
        repositoryId: row.id, status: latest.status, message: latest.message, attemptedAt: latest.attemptedAt,
        failureCode: latest.failureCode, retryAt: latest.retryAt,
      },
      lastCompleteSyncAt: sync?.completedAt ?? null,
      noteText: noteText.get(row.id)?.join("\n") ?? "",
      accounts: [...new Map(linked.map(link => [link.account, { id: link.account, login: link.login }])).values()],
    };
  });
}
