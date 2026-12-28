import "server-only";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import type { NextRequest } from "next/server";
import type { DiscoveryEntry, RemoteRepository, RepositoryLocator } from "../../lib/repository";
import { database, type AppDatabase, type AppTransaction } from "../db";
import { repositories, repositoryCredentials, syncRecords } from "../db/schema";
import { RequestError } from "../http";
import { readSecretBytes, requireVault } from "../vault";
import { GitHubFailure, github, repositoryLocator } from "./client";
import { getCredential, saveCooldown } from "./credentials";

function importCandidates(value: unknown): Array<RepositoryLocator & { nodeId: string }> {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new RequestError(400, "Select between 1 and 100 repositories to import.");
  }
  const entries = new Map<string, RepositoryLocator & { nodeId: string }>();
  for (const entry of value) {
    const locator = typeof entry?.fullName === "string" ? repositoryLocator(entry.fullName) : undefined;
    if (!locator || typeof entry.nodeId !== "string" || !entry.nodeId || entry.nodeId.length > 256) {
      throw new RequestError(400, "The repository selection is invalid. Refresh discovery.");
    }
    entries.set(entry.nodeId, { ...locator, nodeId: entry.nodeId });
  }
  return [...entries.values()];
}

function withImported(remote: RemoteRepository[]): DiscoveryEntry[] {
  if (!remote.length) return [];
  const existing = new Set(database().select({ nodeId: repositories.nodeId }).from(repositories)
    .where(inArray(repositories.nodeId, remote.map(({ nodeId }) => nodeId))).all().map(row => row.nodeId));
  return remote.map(entry => ({ ...entry, imported: existing.has(entry.nodeId) }));
}

function writeImport(tx: Pick<AppDatabase, "select" | "insert" | "update">, credentialId: string, entry: RemoteRepository) {
  const previous = tx.select().from(repositories).where(eq(repositories.nodeId, entry.nodeId)).get();
  const record = tx.insert(repositories).values({ id: randomUUID(), ...entry })
    .onConflictDoUpdate({ target: repositories.nodeId, set: entry })
    .returning({ id: repositories.id }).get();
  if (previous && (previous.defaultBranch !== entry.defaultBranch || previous.fullName !== entry.fullName)) {
    tx.update(syncRecords).set({ commitState: "stale" }).where(eq(syncRecords.repositoryId, record.id)).run();
  }
  const checkedAt = new Date().toISOString();
  const observed = { access: "available", checkedAt, lastSuccessAt: checkedAt };
  tx.insert(repositoryCredentials).values({ repositoryId: record.id, credentialId, ...observed })
    .onConflictDoUpdate({ target: [repositoryCredentials.repositoryId, repositoryCredentials.credentialId], set: observed }).run();
  return { id: record.id, added: !previous };
}

export function persistImport(db: AppDatabase, credentialId: string, revision: number, entry: RemoteRepository) {
  return db.transaction((tx) => {
    if (getCredential(credentialId, tx).revision !== revision) {
      throw new RequestError(409, "This credential changed. Discover repositories again.");
    }
    return writeImport(tx, credentialId, entry).id;
  });
}

export async function discoverConnection(db: AppDatabase, key: () => Buffer, id: string,
  checkpoint: (tx: AppTransaction, added: number) => void,
  onImported?: (credentialId: string, saved: Array<{ id: string; metadata: RemoteRepository }>) => void) {
  const credential = getCredential(id, db);
  if (credential.rateLimitedUntil && credential.rateLimitedUntil > Date.now()) {
    throw new GitHubFailure("rate-limit", undefined, credential.rateLimitedUntil);
  }
  const token = readSecretBytes(db, key(), credential.secretId, `credential:${id}:token`);
  const discovered = new Map<string, RemoteRepository>();
  try {
    let page: number | null = 1;
    while (page !== null) {
      key();
      const result = await github.list(token, credential.ownerKind, credential.resourceOwner, page);
      for (const entry of result.repositories) discovered.set(entry.nodeId, entry);
      page = result.next;
    }
  } catch (error) {
    if (GitHubFailure.is(error) && error.code === "rate-limit") saveCooldown(db, credential, error);
    throw error;
  } finally {
    token.fill(0);
  }
  key();
  const saved: Array<{ id: string; metadata: RemoteRepository }> = [];
  db.transaction((tx) => {
    if (getCredential(id, tx).revision !== credential.revision) {
      throw new RequestError(409, "The credential changed during discovery. Try again.");
    }
    let added = 0;
    for (const entry of discovered.values()) {
      const record = writeImport(tx, id, entry);
      if (record.added) added++;
      saved.push({ id: record.id, metadata: entry });
    }
    checkpoint(tx, added);
  });
  onImported?.(id, saved);
}

export async function discoveryAction(request: NextRequest, fields: Record<string, unknown>) {
  const session = requireVault(request);
  const { action, credentialId } = fields;
  if (typeof credentialId !== "string") throw new RequestError(400, "Select a credential.");
  const credential = getCredential(credentialId);
  if (credential.rateLimitedUntil && credential.rateLimitedUntil > Date.now()) {
    throw new RequestError(422, new GitHubFailure("rate-limit").message);
  }
  const token = readSecretBytes(database(), session.key, credential.secretId, `credential:${credential.id}:token`);
  try {
    if (action === "discover") {
      const { page } = fields;
      if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) {
        throw new RequestError(400, "Select a valid discovery page.");
      }
      const result = await github.list(token, credential.ownerKind, credential.resourceOwner, page);
      return { entries: withImported(result.repositories), next: result.next };
    }
    if (action === "lookup") {
      const locator = typeof fields.lookup === "string" && fields.lookup.length <= 500
        ? repositoryLocator(fields.lookup) : undefined;
      if (!locator) throw new RequestError(400, "Enter owner/repository or a GitHub repository URL.");
      return { entries: withImported([await github.repository(token, locator)]) };
    }
    if (action === "import") {
      const selection = importCandidates(fields.entries);
      const saved: string[] = [];
      const errors: Array<{ nodeId: string; message: string }> = [];
      for (const candidate of selection) {
        try {
          const entry = await github.repository(token, candidate);
          if (candidate.nodeId !== entry.nodeId) {
            errors.push({ nodeId: candidate.nodeId, message: "Repository identity changed. Discover it again." });
            continue;
          }
          if (requireVault(request) !== session) throw new RequestError(423, "Unlock the vault and try again.");
          persistImport(database(), credential.id, credential.revision, entry);
          saved.push(entry.nodeId);
        } catch (error) {
          if (!(GitHubFailure.is(error))) throw error;
          if (error.code === "rate-limit") saveCooldown(database(), credential, error);
          errors.push({ nodeId: candidate.nodeId, message: error.message });
          if (error.code === "rate-limit" || error.code === "auth" || error.code === "offline") break;
        }
      }
      return { saved, errors };
    }
    throw new RequestError(400, "Choose a discovery or import action.");
  } catch (error) {
    if (GitHubFailure.is(error) && error.code === "rate-limit") saveCooldown(database(), credential, error);
    if (GitHubFailure.is(error)) throw new RequestError(422, error.message);
    throw error;
  } finally {
    token.fill(0);
  }
}
