import "server-only";
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { database } from "../db";
import { accounts, credentials, secrets } from "../db/schema";
import { RequestError } from "../http";
import { encryptedSecret, requireVault } from "../vault";
import { GitHubFailure, github, validOwner, type ResourceKind } from "./client";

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

export async function connectCredential(request: NextRequest, fields: Record<string, unknown>) {
  const session = requireVault(request);
  const { token, ownerKind, resourceOwner, label } = fields;
  if (!validToken(token)) throw new RequestError(400, "Enter a fine-grained GitHub personal access token.");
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
    const result = await github.checkDiscovery(token, ownerKind as ResourceKind, owner);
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
    if (error instanceof GitHubFailure) throw new RequestError(422, error.message);
    throw error;
  }
}
