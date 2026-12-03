import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { createEncryptor, DecryptionError } from "@/server/security/encryption";
import { parseEncryptionKeys } from "@/shared/config/env";

const key = () => randomBytes(32).toString("base64");

describe("token encryption (AES-256-GCM)", () => {
  const k1 = key();
  const k2 = key();
  const enc = createEncryptor(parseEncryptionKeys(`k1:${k1}`, "k1"));

  it("round-trips and never contains the plaintext", () => {
    const secret = "ory_at_super-secret-access-token";
    const envelope = enc.encrypt(secret, "merchant:a:access_token");
    expect(envelope).not.toContain(secret);
    expect(envelope.startsWith("v1.k1.")).toBe(true);
    expect(enc.decrypt(envelope, "merchant:a:access_token")).toBe(secret);
  });

  it("uses a fresh IV each time", () => {
    expect(enc.encrypt("same", "ctx")).not.toBe(enc.encrypt("same", "ctx"));
  });

  it("binds ciphertext to its context (AAD): copying to another merchant/field fails", () => {
    const envelope = enc.encrypt("token", "merchant:a:access_token");
    expect(() => enc.decrypt(envelope, "merchant:b:access_token")).toThrow(DecryptionError);
    expect(() => enc.decrypt(envelope, "merchant:a:refresh_token")).toThrow(DecryptionError);
  });

  it("detects tampering", () => {
    const parts = enc.encrypt("token", "ctx").split(".");
    const ct = Buffer.from(parts[4], "base64url");
    ct[0] ^= 0xff;
    parts[4] = ct.toString("base64url");
    expect(() => enc.decrypt(parts.join("."), "ctx")).toThrow(DecryptionError);
    expect(() => enc.decrypt("garbage", "ctx")).toThrow(DecryptionError);
  });

  it("supports key rotation: old ciphertexts stay readable, new ones use the active key", () => {
    const old = enc.encrypt("token", "ctx");
    const rotated = createEncryptor(parseEncryptionKeys(`k1:${k1},k2:${k2}`, "k2"));
    expect(rotated.decrypt(old, "ctx")).toBe("token");
    const fresh = rotated.encrypt("token", "ctx");
    expect(rotated.keyIdOf(fresh)).toBe("k2");
    // once k1 is removed, old ciphertexts can no longer be read (so rotate before removing)
    const onlyK2 = createEncryptor(parseEncryptionKeys(`k2:${k2}`, "k2"));
    expect(() => onlyK2.decrypt(old, "ctx")).toThrow(/Unknown encryption key/);
  });

  it("rejects malformed key configuration", () => {
    expect(() => parseEncryptionKeys(undefined, undefined)).toThrow(/TOKEN_ENCRYPTION_KEYS/);
    expect(() => parseEncryptionKeys("k1:" + randomBytes(16).toString("base64"), "k1")).toThrow(/32 bytes/);
    expect(() => parseEncryptionKeys(`k1:${k1}`, "k9")).toThrow(/not present/);
    expect(() => parseEncryptionKeys(`k1:${k1},k1:${k2}`, "k1")).toThrow(/Duplicate/);
  });
});
