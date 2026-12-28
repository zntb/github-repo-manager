import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { secrets } from "../src/server/db/schema";
import { guardRequest } from "../src/server/http";
import { freeAttempts, longestDelay, UnlockAttempts } from "../src/server/vault/attempts";
import { encryptedSecret, readSecret, readSecretBytes } from "../src/server/vault";
import { seal, unseal, unwrapKey, wrapKey } from "../src/server/vault/crypto";
import { idleMilliseconds, sessionMilliseconds, VaultSessions } from "../src/server/vault/sessions";

test("scrypt wrapping only opens under the correct passphrase", async () => {
  const key = randomBytes(32);
  const envelope = await wrapKey("correct fixture passphrase", key);
  await expect(unwrapKey("wrong fixture passphrase", envelope)).resolves.toBeUndefined();
  await expect(unwrapKey("correct fixture passphrase", envelope)).resolves.toEqual(key);
});

test("secret encryption authenticates ciphertext and record identity", () => {
  const key = randomBytes(32);
  const ciphertext = seal(key, "record:1:field", Buffer.from("fixture-value"));
  const second = seal(key, "record:1:field", Buffer.from("fixture-value"));
  expect(ciphertext.nonce).not.toEqual(second.nonce);
  expect(unseal(key, "record:1:field", ciphertext).toString()).toBe("fixture-value");
  expect(() => unseal(key, "record:2:field", ciphertext)).toThrow();
  ciphertext.tag[0] ^= 0x80;
  expect(() => unseal(key, "record:1:field", ciphertext)).toThrow();
});

test("status checks never renew an unlock and protected activity cannot pass the absolute limit", () => {
  let time = 0;
  const sessions = new VaultSessions(() => time);
  const idle = sessions.create(Buffer.alloc(32));
  const active = sessions.create(Buffer.alloc(32));
  for (time = 60_000; time < sessionMilliseconds; time += 60_000) {
    expect(sessions.get(idle.token)?.expires).toBe(time < idleMilliseconds ? idleMilliseconds : undefined);
    expect(sessions.get(active.token, true)?.expires).toBe(Math.min(time + idleMilliseconds, sessionMilliseconds));
  }
  expect(sessions.get(active.token, true)).toBeUndefined();
});

test("a session expires when idle and an empty process cannot recover it", () => {
  let time = 0;
  const sessions = new VaultSessions(() => time);
  const { token } = sessions.create(Buffer.alloc(32, 1));
  time += idleMilliseconds - 1;
  const session = sessions.get(token, true)!;
  expect(new VaultSessions().get(token)).toBeUndefined();
  time += idleMilliseconds;
  expect(sessions.get(token)).toBeUndefined();
  expect(session.key).toEqual(Buffer.alloc(32));
});

test("repeated failed unlocks wait with a growing delay that a success clears", () => {
  let time = 0;
  const attempts = new UnlockAttempts(() => time);
  for (let attempt = 0; attempt < freeAttempts; attempt++) {
    attempts.fail();
    expect(attempts.wait()).toBe(0);
  }
  attempts.fail();
  expect(attempts.wait()).toBe(1_000);
  time += 1_000;
  expect(attempts.wait()).toBe(0);
  attempts.fail();
  expect(attempts.wait()).toBe(2_000);
  for (let attempt = 0; attempt < 20; attempt++) { time += 2_000; attempts.fail(); }
  expect(attempts.wait()).toBe(longestDelay);
  attempts.reset();
  expect(attempts.wait()).toBe(0);
});

test("a stored secret can be read as a buffer the caller clears", () => {
  const { client, orm } = openDatabase(":memory:");
  const key = randomBytes(32);
  try {
    const record = encryptedSecret(key, "credential:one:token", "fixture-token", "one");
    orm.insert(secrets).values(record).run();
    const bytes = readSecretBytes(orm, key, "one", "credential:one:token");
    expect(bytes.toString("utf8")).toBe("fixture-token");
    bytes.fill(0);
    expect(bytes.every(byte => byte === 0)).toBe(true);
    expect(readSecret(orm, key, "one", "credential:one:token")).toBe("fixture-token");
    expect(() => readSecretBytes(orm, key, "one", "credential:two:token")).toThrow("unavailable");
  } finally { client.close(); }
});

test("state-changing requests must use the exact Host and origin", () => {
  const origin = "http://127.0.0.1:3000";
  const post = (host: string, supplied: string) => new Request(origin, {
    method: "POST",
    headers: { host, origin: supplied },
  });
  expect(() => guardRequest(post("127.0.0.1:3000", origin), origin)).not.toThrow();
  expect(() => guardRequest(post("other.test", origin), origin)).toThrow();
  expect(() => guardRequest(post("127.0.0.1:3000", "http://127.0.0.1:3001"), origin)).toThrow();
});
