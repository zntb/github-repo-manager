import "server-only";
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";

const parameters = { version: 1, scryptN: 2 ** 17, scryptR: 8, scryptP: 1 };
const wrapBinding = "repository-manager:vault:1";

interface CipherRecord {
  nonce: Buffer;
  tag: Buffer;
  ciphertext: Buffer;
}

type VaultEnvelope = typeof parameters & {
  salt: Buffer;
  nonce: Buffer;
  tag: Buffer;
  wrappedKey: Buffer;
};

function derive(passphrase: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(passphrase, salt, 32, {
      N: parameters.scryptN,
      r: parameters.scryptR,
      p: parameters.scryptP,
      maxmem: 160 * 1024 * 1024,
    }, (error, key) => error ? reject(error) : resolve(key));
  });
}

export function seal(key: Buffer, binding: string, value: Buffer): CipherRecord {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(binding, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
  return { nonce, tag: cipher.getAuthTag(), ciphertext };
}

export function unseal(key: Buffer, binding: string, record: CipherRecord): Buffer {
  const cipher = createDecipheriv("aes-256-gcm", key, record.nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(binding, "utf8"));
  cipher.setAuthTag(record.tag);
  const provisional = cipher.update(record.ciphertext);
  try {
    return Buffer.concat([provisional, cipher.final()]);
  } finally {
    provisional.fill(0);
  }
}

export async function wrapKey(passphrase: string, dataKey: Buffer): Promise<VaultEnvelope> {
  const salt = randomBytes(16);
  const wrappingKey = await derive(passphrase, salt);
  try {
    const { ciphertext, ...record } = seal(wrappingKey, wrapBinding, dataKey);
    return { ...parameters, ...record, salt, wrappedKey: ciphertext };
  } finally {
    wrappingKey.fill(0);
  }
}

export async function unwrapKey(passphrase: string, envelope: VaultEnvelope): Promise<Buffer | undefined> {
  if (envelope.version !== parameters.version || envelope.scryptN !== parameters.scryptN ||
    envelope.scryptR !== parameters.scryptR || envelope.scryptP !== parameters.scryptP ||
    envelope.salt.length !== 16 || envelope.wrappedKey.length !== 32) return undefined;

  const wrappingKey = await derive(passphrase, envelope.salt);
  try {
    return unseal(wrappingKey, wrapBinding, { ...envelope, ciphertext: envelope.wrappedKey });
  } catch {
    return undefined;
  } finally {
    wrappingKey.fill(0);
  }
}
