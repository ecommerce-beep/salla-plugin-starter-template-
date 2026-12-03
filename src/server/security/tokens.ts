import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Opaque random token suitable for cookies and one-time links (256 bits). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Only hashes of session/login tokens are stored, so a DB leak can't be replayed. */
export function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function hmacSha256Hex(key: string, value: string | Buffer): string {
  return createHmac("sha256", key).update(value).digest("hex");
}

/** Constant-time comparison of two strings (length leak only). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) {
    // Still do a comparison so the timing doesn't reveal which branch ran.
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}
