import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { secrets, vault } from "../src/server/db/schema";
import { encryptedSecret, readSecret, rewrapVault, vaultEnvelope } from "../src/server/vault";
import { unwrapKey, wrapKey } from "../src/server/vault/crypto";

// Repeated vault key derivation can take longer on shared CI runners.
test("rewrap is atomic and keeps the existing ciphertext available with the new passphrase", async () => {
  const { orm, client } = openDatabase(":memory:");
  const key = randomBytes(32);
  const previous = "previous fixture passphrase";
  const next = "new fixture passphrase";
  try {
    const wrapped = await wrapKey(previous, key);
    orm.insert(vault).values({ id: 1, ...wrapped }).run();
    const record = encryptedSecret(key, "fixture:secret:actual", "fixture encrypted value");
    orm.insert(secrets).values(record).run();
    await expect(rewrapVault(orm, "wrong", next, () => undefined)).rejects.toThrow(/current passphrase/);
    expect(vaultEnvelope(orm)?.salt).toEqual(wrapped.salt);
    await expect(rewrapVault(orm, previous, next, () => { throw new Error("session closed"); })).rejects.toThrow(/session closed/);
    expect(vaultEnvelope(orm)?.salt).toEqual(wrapped.salt);

    await rewrapVault(orm, previous, next, () => undefined);
    const current = vaultEnvelope(orm)!;
    expect(current.salt).not.toEqual(wrapped.salt);
    await expect(unwrapKey(previous, current)).resolves.toBeUndefined();
    const nextKey = await unwrapKey(next, current);
    expect(nextKey).toEqual(key);
    expect(orm.select().from(secrets).get()).toEqual(record);
    expect(readSecret(orm, nextKey!, record.id, record.binding)).toBe("fixture encrypted value");
  } finally { client.close(); }
}, 15_000);
