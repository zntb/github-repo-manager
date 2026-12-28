import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { database, type AppDatabase } from "../db";
import { accounts, credentials, repositoryCredentials, secrets, validators } from "../db/schema";
import { RequestError } from "../http";
import { requireRepository } from "../repository-local";
import { encryptedSecret, requireVault } from "../vault";
import { GitHubFailure, github, validOwner, type GitHubUser } from "./client";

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

export function credentialDtoList() {
  return database().select({
    id: credentials.id,
    login: accounts.login,
    label: credentials.label,
    ownerKind: credentials.ownerKind,
    resourceOwner: credentials.resourceOwner,
    validation: credentials.validation,
    validatedAt: credentials.validatedAt,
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
      const account = tx.insert(accounts).values({ id: randomUUID(), ...user })
        .onConflictDoUpdate({ target: accounts.nodeId, set: { login: user.login, name: user.name } })
        .returning({ id: accounts.id }).get();
      tx.insert(secrets).values(secret).run();
      tx.insert(credentials).values({
        id, accountId: account.id, label: label.trim(), ownerKind, resourceOwner: owner, secretId: secret.id,
        validation: result.observed > 0 ? "observed" : "empty", validatedAt: new Date().toISOString(),
      }).run();
    });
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
      rateLimitedUntil: null,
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

export function disconnectCredential(db: AppDatabase, id: string) {
  db.transaction((tx) => {
    const previous = getCredential(id, tx);
    tx.delete(credentials).where(eq(credentials.id, id)).run();
    tx.delete(secrets).where(eq(secrets.id, previous.secretId)).run();
  });
}

export async function manageCredential(request: NextRequest, fields: Record<string, unknown>) {
  const { action, credentialId, token } = fields;
  if (typeof credentialId !== "string") throw new RequestError(400, "Select a credential.");
  const db = database();
  if (action === "disconnect") {
    disconnectCredential(db, credentialId);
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
