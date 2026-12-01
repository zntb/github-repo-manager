import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { database, type AppDatabase } from "../db";
import { secrets, vault } from "../db/schema";
import { RequestError } from "../http";
import { seal, unseal, unwrapKey, wrapKey } from "./crypto";
import { cookieName, vaultSessions } from "./sessions";

export function vaultEnvelope(db = database()) {
  return db.select().from(vault).where(eq(vault.id, 1)).get();
}

let authenticationInProgress = false;

export async function startVaultSession(action: "create" | "unlock", passphrase: string, previous?: string) {
  if (authenticationInProgress) throw new RequestError(409, "Wait for the vault operation to finish.");
  authenticationInProgress = true;
  let key: Buffer | undefined;
  try {
    const existing = vaultEnvelope();
    if (action === "create") {
      if (existing) throw new RequestError(409, "The vault is already initialized.");
      if (passphrase.length < 12) throw new RequestError(400, "Use at least 12 characters.");
      key = randomBytes(32);
      const envelope = await wrapKey(passphrase, key);
      const inserted = database().insert(vault).values({ id: 1, ...envelope }).onConflictDoNothing().run();
      if (inserted.changes !== 1) throw new RequestError(409, "The vault is already initialized.");
    } else {
      if (!existing) throw new RequestError(409, "Initialize the vault first.");
      key = await unwrapKey(passphrase, existing);
      if (!key) throw new RequestError(401, "Could not unlock with that passphrase.");
    }
    vaultSessions.delete(previous);
    return vaultSessions.create(key);
  } finally {
    key?.fill(0);
    authenticationInProgress = false;
  }
}

export function requireVault(request: NextRequest) {
  const token = request.cookies.get(cookieName)?.value;
  const session = vaultSessions.get(token, true);
  if (!session) throw new RequestError(423, "Unlock the vault and try again.");
  return session;
}

export function encryptedSecret(key: Buffer, binding: string, value: string, id: string = randomUUID()) {
  const plaintext = Buffer.from(value, "utf8");
  try {
    return { id, binding, version: 1, ...seal(key, binding, plaintext) };
  } finally {
    plaintext.fill(0);
  }
}

export function readSecret(db: AppDatabase, key: Buffer, id: string, binding: string): string {
  const record = db.select().from(secrets).where(eq(secrets.id, id)).get();
  if (!record || record.binding !== binding || record.version !== 1) {
    throw new RequestError(409, "The stored secret is unavailable.");
  }
  let plaintext: Buffer | undefined;
  try {
    plaintext = unseal(key, binding, record);
    return plaintext.toString("utf8");
  } catch {
    throw new RequestError(409, "The stored secret could not be decrypted.");
  } finally {
    plaintext?.fill(0);
  }
}
