import "server-only";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { SyncAccount } from "../../lib/sync-selection";
import type { AppDatabase } from "../db";
import { accounts, credentials, repositoryCredentials } from "../db/schema";

// Include credentials that have yet to discover a repository. Only the version
// and counts leave the server for credentials, never the token or its ciphertext.
export function syncAccounts(db: Pick<AppDatabase, "select">): SyncAccount[] {
  const rows = db.select({
    id: accounts.id, login: accounts.login, credentialId: credentials.id, revision: credentials.revision,
    repositoryId: repositoryCredentials.repositoryId,
  }).from(accounts).innerJoin(credentials, eq(credentials.accountId, accounts.id))
    .leftJoin(repositoryCredentials, eq(repositoryCredentials.credentialId, credentials.id))
    .orderBy(accounts.login, accounts.id, credentials.id, repositoryCredentials.repositoryId).all();
  return Array.from(Map.groupBy(rows, row => row.id), ([id, links]) => ({
    id, login: links[0].login,
    credentialCount: new Set(links.map(link => link.credentialId)).size,
    repositoryIds: [...new Set(links.flatMap(link => link.repositoryId ? [link.repositoryId] : []))],
    version: createHash("sha256").update(JSON.stringify(links)).digest("hex"),
  }));
}
