import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { EncryptionKeyring } from "@/shared/config/env";

/**
 * Authenticated encryption for secrets at rest (AES-256-GCM).
 *
 * Envelope: v1.<keyId>.<iv>.<authTag>.<ciphertext>   (base64url parts)
 *
 * - A fresh 96-bit IV per encryption.
 * - `context` is bound as Additional Authenticated Data (e.g. "merchant:<id>:access_token"),
 *   so a ciphertext copied into another row or column fails to decrypt.
 * - The key id travels with the ciphertext, so several keys can be active for
 *   decryption while only the "active" key encrypts. That is the rotation strategy:
 *   add a new key, make it active, run `npm run keys:rotate`, then remove the old key.
 */

const VERSION = "v1";
const ALGO = "aes-256-gcm";

export class DecryptionError extends Error {
  constructor(message = "Unable to decrypt value") {
    super(message);
    this.name = "DecryptionError";
  }
}

export interface Encryptor {
  encrypt(plaintext: string, context: string): string;
  decrypt(envelope: string, context: string): string;
  keyIdOf(envelope: string): string;
  readonly activeKeyId: string;
}

export function createEncryptor(keyring: EncryptionKeyring): Encryptor {
  const keyFor = (id: string) => {
    const key = keyring.keys.get(id);
    if (!key) throw new DecryptionError(`Unknown encryption key id "${id}"`);
    return key;
  };

  return {
    activeKeyId: keyring.activeKeyId,

    encrypt(plaintext, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv(ALGO, keyFor(keyring.activeKeyId), iv);
      cipher.setAAD(Buffer.from(context, "utf8"));
      const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [VERSION, keyring.activeKeyId, iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
    },

    decrypt(envelope, context) {
      const parts = envelope.split(".");
      if (parts.length !== 5 || parts[0] !== VERSION) throw new DecryptionError("Malformed encrypted value");
      const [, keyId, ivB64, tagB64, ctB64] = parts;
      try {
        const decipher = createDecipheriv(ALGO, keyFor(keyId), Buffer.from(ivB64, "base64url"));
        decipher.setAAD(Buffer.from(context, "utf8"));
        decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
        return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString("utf8");
      } catch (e) {
        if (e instanceof DecryptionError) throw e;
        throw new DecryptionError();
      }
    },

    keyIdOf(envelope) {
      return envelope.split(".")[1] ?? "";
    },
  };
}

export function generateEncryptionKey(): string {
  return randomBytes(32).toString("base64");
}
