import "server-only";
import { eq } from "drizzle-orm";
import type { CatalogueEntry } from "../lib/catalogue";
import { effectiveStack } from "../lib/stack";
import { database } from "./db";
import { accounts, credentials, repositories, repositoryCredentials } from "./db/schema";
import { stackRecords } from "./stack";

export function loadCatalogue(id?: string): CatalogueEntry[] {
  const db = database();
  const rows = db.select().from(repositories).where(id === undefined ? undefined : eq(repositories.id, id)).all();
  const stacks = stackRecords(id, db);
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
  return rows.map((row) => {
    const linked = byRepository.get(row.id) ?? [];
    return {
      ...row,
      ...effectiveStack(stacks.detected.get(row.id), stacks.overrides.get(row.id)),
      access: linked.length ? linked.some(link => link.access === "available") ? "Access observed" : "Access unconfirmed" : "Local only",
      syncStatus: "Never synced",
      accounts: [...new Map(linked.map(link => [link.account, { id: link.account, login: link.login }])).values()],
    };
  });
}
