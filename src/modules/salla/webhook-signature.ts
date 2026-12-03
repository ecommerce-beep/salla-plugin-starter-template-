import { hmacSha256Hex, safeEqual } from "@/server/security/tokens";

/**
 * Salla webhook authentication (https://docs.salla.dev/421119m0).
 *
 * - "signature" strategy (default for partner apps): header `X-Salla-Signature`
 *   = hex(HMAC-SHA256(secret, rawBody)). We hash the *raw* bytes we received,
 *   never a re-serialised JSON object, because re-serialising can change bytes.
 * - "token" strategy: the docs are ambiguous about the header, so the token is
 *   accepted from `Authorization` (optionally "Bearer <token>") or `X-Salla-Signature`.
 *
 * All comparisons are constant time. Call this BEFORE parsing or any side effect.
 */

export type WebhookStrategy = "signature" | "token";

export interface VerifyInput {
  rawBody: Buffer;
  headers: Headers;
  secret: string;
  strategy: WebhookStrategy;
}

export type VerifyResult = { ok: true } | { ok: false; reason: "missing_header" | "strategy_mismatch" | "invalid_signature" };

export function computeSallaSignature(secret: string, rawBody: Buffer | string): string {
  return hmacSha256Hex(secret, rawBody);
}

export function verifySallaWebhook({ rawBody, headers, secret, strategy }: VerifyInput): VerifyResult {
  const announced = headers.get("x-salla-security-strategy")?.trim().toLowerCase();
  // If Salla announces a strategy, it must match what we're configured for (prevents downgrade).
  if (announced && announced !== strategy) return { ok: false, reason: "strategy_mismatch" };

  if (strategy === "signature") {
    const provided = headers.get("x-salla-signature")?.trim().toLowerCase();
    if (!provided) return { ok: false, reason: "missing_header" };
    const expected = computeSallaSignature(secret, rawBody);
    return safeEqual(provided, expected) ? { ok: true } : { ok: false, reason: "invalid_signature" };
  }

  const candidates = [headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim(), headers.get("x-salla-signature")?.trim()].filter(
    (v): v is string => !!v,
  );
  if (candidates.length === 0) return { ok: false, reason: "missing_header" };
  // Evaluate every candidate (no short-circuit) to keep timing uniform.
  const matches = candidates.map((c) => safeEqual(c, secret));
  return matches.includes(true) ? { ok: true } : { ok: false, reason: "invalid_signature" };
}
