import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { database, type AppDatabase } from "../db";
import { secrets, vault } from "../db/schema";
import { RequestError } from "../http";
import { UnlockAttempts } from "./attempts";
import { seal, unseal, unwrapKey, wrapKey } from "./crypto";
import { cookieName, vaultSessions } from "./sessions";

export function vaultEnvelope(db = database()) {
  return db.select().from(vault).where(eq(vault.id, 1)).get();
}

const state = globalThis as typeof globalThis & {
  repositoryManagerAuthentication?: { busy: boolean; epoch: number };
  repositoryManagerUnlockAttempts?: UnlockAttempts;
};
const authentication = state.repositoryManagerAuthentication ??= { busy: false, epoch: 0 };
const unlockAttempts = state.repositoryManagerUnlockAttempts ??= new UnlockAttempts();

async function authenticate<T>(work: (check: () => void) => Promise<T>) {
  if (authentication.busy) throw new RequestError(409, "Wait for the vault operation to finish.");
  const epoch = authentication.epoch;
  authentication.busy = true;
  try {
    return await work(() => {
      if (epoch !== authentication.epoch) throw new RequestError(423, "The vault was locked. Try again.");
    });
  } finally {
    authentication.busy = false;
  }
}

export function lockVault() {
  authentication.epoch++;
  vaultSessions.clear();
}

export function startVaultSession(action: "create" | "unlock", passphrase: string, previous?: string) {
  if (action === "unlock") {
    const wait = unlockAttempts.wait();
    if (wait > 0) {
      throw new RequestError(429, `Too many failed passphrase attempts. Try again in ${Math.ceil(wait / 1_000)} seconds.`);
    }
  }
  return authenticate(async check => {
    let key: Buffer | undefined;
    try {
      const existing = vaultEnvelope();
      if (action === "create") {
        if (existing) throw new RequestError(409, "The vault is already initialized.");
        if (passphrase.length < 12) throw new RequestError(400, "Use at least 12 characters.");
        key = randomBytes(32);
        const envelope = await wrapKey(passphrase, key);
        check();
        const inserted = database().insert(vault).values({ id: 1, ...envelope }).onConflictDoNothing().run();
        if (inserted.changes !== 1) throw new RequestError(409, "The vault is already initialized.");
      } else {
        if (!existing) throw new RequestError(409, "Initialize the vault first.");
        key = await unwrapKey(passphrase, existing);
        if (!key) {
          unlockAttempts.fail();
          throw new RequestError(401, "Could not unlock with that passphrase.");
        }
        unlockAttempts.reset();
      }
      check();
      vaultSessions.delete(previous);
      return vaultSessions.create(key);
    } finally { key?.fill(0); }
  });
}

export async function rewrapVault(db: AppDatabase, previousPassphrase: string, nextPassphrase: string, check: () => void) {
  const previous = vaultEnvelope(db);
  if (!previous) throw new RequestError(409, "Initialize the vault first.");
  const key = await unwrapKey(previousPassphrase, previous);
  if (!key) throw new RequestError(401, "The current passphrase did not unlock the vault.");
  try {
    const wrapped = await wrapKey(nextPassphrase, key);
    check();
    const updated = db.update(vault).set(wrapped).where(and(eq(vault.id, 1), eq(vault.salt, previous.salt))).run();
    if (updated.changes !== 1) throw new RequestError(409, "The vault changed. Unlock it and try again.");
  } finally { key.fill(0); }
}

export function changeVaultPassphrase(request: NextRequest, previous: string, next: string) {
  return authenticate(async check => {
    const session = requireVault(request);
    if (next.length < 12) throw new RequestError(400, "Use at least 12 characters for the new passphrase.");
    await rewrapVault(database(), previous, next, () => {
      check();
      if (requireVault(request) !== session) throw new RequestError(423, "Unlock the vault and try again.");
    });
    check();
    if (requireVault(request) !== session) throw new RequestError(423, "The passphrase changed. Unlock with the new passphrase.");
    const key = Buffer.from(session.key);
    try {
      vaultSessions.clear();
      return vaultSessions.create(key);
    } finally { key.fill(0); }
  });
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

export function readSecretBytes(db: AppDatabase, key: Buffer, id: string, binding: string): Buffer {
  const record = db.select().from(secrets).where(eq(secrets.id, id)).get();
  if (!record || record.binding !== binding || record.version !== 1) {
    throw new RequestError(409, "The stored secret is unavailable.");
  }
  try {
    return unseal(key, binding, record);
  } catch {
    throw new RequestError(409, "The stored secret could not be decrypted.");
  }
}

export function readSecret(db: AppDatabase, key: Buffer, id: string, binding: string): string {
  const plaintext = readSecretBytes(db, key, id, binding);
  try {
    return plaintext.toString("utf8");
  } finally {
    plaintext.fill(0);
  }
}
