import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, exists, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { NextRequest } from "next/server";
import type { AccessCheck, Connection, DisconnectPreview } from "../../lib/credentials";
import type { RemoteRepository } from "../../lib/repository";
import { database, type AppDatabase } from "../db";
import { accounts, credentials, repositoryCredentials, secrets, validators } from "../db/schema";
import { RequestError } from "../http";
import { requireRepository } from "../repository-local";
import { newSaveId, previousSave, recordSave } from "../save-operations";
import { encryptedSecret, readSecretBytes, requireVault } from "../vault";
import { GitHubFailure, github, validOwner, type GitHubUser } from "./client";
import { allowedFile, evidenceLimit } from "./stack-paths";

type Credential = typeof credentials.$inferSelect;

export function saveCooldown(db: Pick<AppDatabase, "update">, credential: Pick<Credential, "id" | "revision">,
  failure: GitHubFailure) {
  const until = failure.retryAt ?? Date.now() + 60_000;
  const saved = db.update(credentials).set({
    rateLimitedUntil: sql`max(coalesce(${credentials.rateLimitedUntil}, 0), ${until})`,
  }).where(and(eq(credentials.id, credential.id), eq(credentials.revision, credential.revision)))
    .returning({ until: credentials.rateLimitedUntil }).get();
  return saved?.until ?? until;
}

export function getCredential(id: string, db: Pick<AppDatabase, "select"> = database()) {
  const saved = db.select().from(credentials).where(eq(credentials.id, id)).get();
  if (!saved) throw new RequestError(404, "This credential is no longer available.");
  return saved;
}

export function credentialDtoList(): Connection[] {
  return database().select({
    id: credentials.id,
    login: accounts.login,
    label: credentials.label,
    ownerKind: credentials.ownerKind,
    resourceOwner: credentials.resourceOwner,
    validation: credentials.validation,
    validatedAt: credentials.validatedAt,
    accessCheck: credentials.accessCheck,
    rateLimitedUntil: sql<number | null>`case when ${credentials.rateLimitedUntil} > ${Date.now()} then ${credentials.rateLimitedUntil} end`,
  }).from(credentials).innerJoin(accounts, eq(credentials.accountId, accounts.id))
    .orderBy(asc(accounts.login), asc(credentials.label), asc(credentials.id)).all();
}

export function validToken(value: unknown): value is string {
  return typeof value === "string" && /^github_pat_[a-z\d_]{1,490}$/i.test(value);
}

/** Explains why a token was refused, so a wrong token type is not a mystery. */
export function tokenProblem(value: unknown) {
  const generic = "Enter a fine-grained GitHub personal access token.";
  if (typeof value !== "string" || !value.trim()) return generic;
  const token = value.trim();
  if (/^ghp_/i.test(token)) {
    return "Classic ghp_ tokens are not supported. Create a fine-grained token; it starts with github_pat_.";
  }
  if (/^(gho|ghu|ghs|ghr|github_pat_\d+_[a-z\d]+_)/i.test(token) || !/^github_pat_/i.test(token)) {
    return "This is not a fine-grained token. It must start with github_pat_.";
  }
  return "This fine-grained token is not valid. Copy it again from GitHub.";
}

export async function connectCredential(request: NextRequest, fields: Record<string, unknown>) {
  const session = requireVault(request);
  const operationId = newSaveId(fields.operationId);
  if (previousSave(database(), operationId, "credential")) return credentialDtoList();
  const { token, ownerKind, resourceOwner, label } = fields;
  if (!validToken(token)) throw new RequestError(400, tokenProblem(token));
  if ((ownerKind !== "personal" && ownerKind !== "organization") ||
    typeof resourceOwner !== "string" || !validOwner(resourceOwner.trim()) ||
    typeof label !== "string" || !label.trim() || label.trim().length > 100) {
    throw new RequestError(400, "Enter a credential label and a valid resource owner.");
  }
  const owner = resourceOwner.trim();
  try {
    const user = await github.user(token);
    if (ownerKind === "personal" && user.login.toLowerCase() !== owner.toLowerCase()) {
      throw new RequestError(400, "For a personal credential, enter the login returned by GitHub.");
    }
    const result = await github.checkDiscovery(token, ownerKind, owner);
    if (requireVault(request) !== session) throw new RequestError(423, "Unlock the vault and try again.");
    const id = randomUUID();
    const secret = encryptedSecret(session.key, `credential:${id}:token`, token);
    database().transaction((tx) => {
      if (previousSave(tx, operationId, "credential")) return;
      const account = tx.insert(accounts).values({ id: randomUUID(), ...user })
        .onConflictDoUpdate({ target: accounts.nodeId, set: { login: user.login, name: user.name } })
        .returning({ id: accounts.id }).get();
      tx.insert(secrets).values(secret).run();
      tx.insert(credentials).values({
        id, accountId: account.id, label: label.trim(), ownerKind, resourceOwner: owner, secretId: secret.id,
        validation: result.observed > 0 ? "observed" : "empty", validatedAt: new Date().toISOString(),
      }).run();
      recordSave(tx, operationId, "credential", id);
    }, { behavior: "immediate" });
    return credentialDtoList();
  } catch (error) {
    if (GitHubFailure.is(error)) throw new RequestError(422, error.message);
    throw error;
  }
}

export function replaceCredentialRecord(db: AppDatabase, previous: Credential, user: GitHubUser,
  token: string, key: Buffer, observed: number) {
  const next = encryptedSecret(key, `credential:${previous.id}:token`, token, previous.secretId);
  db.transaction((tx) => {
    const account = tx.select().from(accounts).where(eq(accounts.id, previous.accountId)).get();
    if (account?.nodeId !== user.nodeId) throw new RequestError(400, "The replacement token belongs to a different GitHub account.");
    const changed = tx.update(credentials).set({
      revision: previous.revision + 1, validatedAt: new Date().toISOString(),
      rateLimitedUntil: null, accessCheck: null,
      validation: observed ? "observed" : "empty",
      resourceOwner: previous.ownerKind === "personal" ? user.login : previous.resourceOwner,
    }).where(and(eq(credentials.id, previous.id), eq(credentials.revision, previous.revision))).run();
    if (changed.changes !== 1) throw new RequestError(409, "The credential changed. Load it again and retry.");
    tx.update(accounts).set({ login: user.login, name: user.name }).where(eq(accounts.id, previous.accountId)).run();
    tx.update(secrets).set(next).where(eq(secrets.id, previous.secretId)).run();
    tx.delete(validators).where(eq(validators.credentialId, previous.id)).run();
    tx.update(repositoryCredentials).set({ access: "unknown", lastSuccessAt: null, checkedAt: new Date().toISOString() })
      .where(eq(repositoryCredentials.credentialId, previous.id)).run();
  });
}

async function sampleFile(token: Buffer, sample: RemoteRepository, ensureCurrent: () => void): Promise<AccessCheck> {
  const repository = sample.fullName;
  ensureCurrent();
  const commit = await github.latestCommit(token, sample);
  if (!commit) return { status: "empty", repository };
  ensureCurrent();
  const root = await github.contents(token, sample, commit.sha, "");
  if (!Array.isArray(root)) throw new GitHubFailure("invalid-response");
  const file = root.find(entry => entry.type === "file" && allowedFile(entry.name) && entry.size <= evidenceLimit);
  if (!file) return { status: "no-file", repository };
  ensureCurrent();
  const content = await github.contents(token, sample, commit.sha, file.name);
  if (Array.isArray(content)) throw new GitHubFailure("invalid-response");
  return { status: "read", repository, file: file.name };
}

export async function checkCredential(db: AppDatabase, id: string, key: () => Buffer) {
  const saved = getCredential(id, db);
  const ensureCurrent = () => {
    const dataKey = key();
    const current = getCredential(id, db);
    if (current.revision !== saved.revision || current.validatedAt !== saved.validatedAt) {
      throw new RequestError(409, "This credential changed. Reload Connections and check again.");
    }
    if (current.rateLimitedUntil && current.rateLimitedUntil > Date.now()) {
      throw new RequestError(429, "GitHub asked this credential to wait. Try again after the rate limit resets.");
    }
    return dataKey;
  };
  const token = readSecretBytes(db, ensureCurrent(), saved.secretId, `credential:${id}:token`);
  let validation = "failed";
  let sample: RemoteRepository | undefined;
  let result: AccessCheck;
  try {
    const user = await github.user(token);
    ensureCurrent();
    const account = db.select().from(accounts).where(eq(accounts.id, saved.accountId)).get();
    if (account?.nodeId !== user.nodeId) throw new RequestError(409, "The token belongs to a different GitHub account.");
    const owner = saved.ownerKind === "personal" ? user.login : saved.resourceOwner;
    const { repositories } = await github.list(token, saved.ownerKind, owner, 1);
    validation = repositories.length ? "observed" : "empty";
    const candidates = repositories.filter(repo => repo.owner.toLowerCase() === owner.toLowerCase());
    sample = candidates.find(repo => repo.visibility === "private") ?? candidates[0];
    result = sample ? await sampleFile(token, sample, ensureCurrent) : { status: "no-sample" };
  } catch (error) {
    if (!GitHubFailure.is(error)) throw error;
    if (error.code === "rate-limit") saveCooldown(db, saved, error);
    result = { status: "failed", code: error.code, repository: sample?.fullName };
  } finally {
    token.fill(0);
  }
  key();
  const changed = db.update(credentials).set({ validation, validatedAt: new Date().toISOString(), accessCheck: result })
    .where(and(eq(credentials.id, id), eq(credentials.revision, saved.revision),
      eq(credentials.validatedAt, saved.validatedAt))).run();
  if (!changed.changes) throw new RequestError(409, "This credential changed. Reload Connections and check again.");
}

export function disconnectPreview(db: Pick<AppDatabase, "select">, id: string): DisconnectPreview {
  const credential = getCredential(id, db);
  const other = alias(repositoryCredentials, "other_link");
  const links = db.select({
    id: repositoryCredentials.repositoryId,
    shared: exists(db.select({ id: other.credentialId }).from(other)
      .where(and(eq(other.repositoryId, repositoryCredentials.repositoryId), ne(other.credentialId, id)))).mapWith(Boolean),
  }).from(repositoryCredentials).where(eq(repositoryCredentials.credentialId, id))
    .orderBy(repositoryCredentials.repositoryId).all();
  const shared = links.filter(link => link.shared).length;
  return {
    localOnly: links.length - shared, shared,
    version: createHash("sha256").update(JSON.stringify([id, credential.revision, links])).digest("hex"),
  };
}

export function disconnectCredential(db: AppDatabase, id: string, version: string) {
  db.transaction((tx) => {
    if (disconnectPreview(tx, id).version !== version) {
      throw new RequestError(409, "The token or repository links changed. Review the impact again.", "stale");
    }
    const previous = getCredential(id, tx);
    tx.delete(credentials).where(eq(credentials.id, id)).run();
    tx.delete(secrets).where(eq(secrets.id, previous.secretId)).run();
  }, { behavior: "immediate" });
}

export async function manageCredential(request: NextRequest, fields: Record<string, unknown>) {
  const { action, credentialId, token } = fields;
  if (typeof credentialId !== "string") throw new RequestError(400, "Select a credential.");
  const db = database();
  if (action === "previewDisconnect") return db.transaction(tx => disconnectPreview(tx, credentialId));
  if (action === "disconnect") {
    if (typeof fields.version !== "string") throw new RequestError(400, "Review the impact before disconnecting.");
    disconnectCredential(db, credentialId, fields.version);
    return credentialDtoList();
  }
  if (action === "check") {
    const session = requireVault(request);
    await checkCredential(db, credentialId, () => {
      if (requireVault(request) !== session) throw new RequestError(423, "Unlock the vault and check again.");
      return session.key;
    });
    return credentialDtoList();
  }
  if (action !== "replace") throw new RequestError(400, "Enter a fine-grained GitHub personal access token.");
  if (!validToken(token)) throw new RequestError(400, tokenProblem(token));
  const session = requireVault(request);
  const saved = getCredential(credentialId, db);
  try {
    const user = await github.user(token);
    const account = db.select().from(accounts).where(eq(accounts.id, saved.accountId)).get();
    if (account?.nodeId !== user.nodeId) throw new RequestError(400, "The replacement token belongs to a different GitHub account.");
    const owner = saved.ownerKind === "personal" ? user.login : saved.resourceOwner;
    const result = await github.checkDiscovery(token, saved.ownerKind, owner);
    if (requireVault(request) !== session) throw new RequestError(423, "Unlock the vault and try again.");
    replaceCredentialRecord(db, saved, user, token, session.key, result.observed);
    return credentialDtoList();
  } catch (error) {
    if (GitHubFailure.is(error)) throw new RequestError(422, error.message);
    throw error;
  }
}

export function linkedCredentials(repositoryId: string, db = database()) {
  return db.select({
    id: credentials.id, label: credentials.label, login: accounts.login,
    resourceOwner: credentials.resourceOwner,
    preferred: repositoryCredentials.preferred, access: repositoryCredentials.access,
  }).from(repositoryCredentials)
    .innerJoin(credentials, eq(credentials.id, repositoryCredentials.credentialId))
    .innerJoin(accounts, eq(accounts.id, credentials.accountId))
    .where(eq(repositoryCredentials.repositoryId, repositoryId))
    .orderBy(accounts.login, credentials.label, credentials.id).all();
}

export function preferCredential(db: AppDatabase, repositoryId: string, id: string) {
  const repository = eq(repositoryCredentials.repositoryId, repositoryId);
  const requested = and(repository, eq(repositoryCredentials.credentialId, id));
  db.transaction((tx) => {
    requireRepository(tx, repositoryId);
    if (id && !tx.select().from(repositoryCredentials).where(requested).get()) {
      throw new RequestError(404, "This credential is no longer linked to the repository.");
    }
    tx.update(repositoryCredentials).set({ preferred: false }).where(repository).run();
    if (id) tx.update(repositoryCredentials).set({ preferred: true }).where(requested).run();
  });
}
