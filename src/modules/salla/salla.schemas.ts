import { z } from "zod";

/**
 * Schemas for data Salla sends us. Based on https://docs.salla.dev/421119m0 and
 * https://docs.salla.dev/partner-apis/app-events. Unknown keys are preserved
 * (`looseObject`) because Salla adds fields over time; we only validate what we use.
 */

/** Salla sends the merchant id as a number in most events and as a string in some. */
export const sallaMerchantIdSchema = z
  .union([z.number().int().positive(), z.string().regex(/^\d{1,20}$/)])
  .transform((v) => BigInt(v));

export const webhookEnvelopeSchema = z.looseObject({
  event: z.string().min(1).max(100).regex(/^[a-z0-9_.-]+$/i, "invalid event name"),
  merchant: sallaMerchantIdSchema,
  created_at: z.string().max(100).optional(),
  data: z.unknown().optional(),
});
export type WebhookEnvelope = z.infer<typeof webhookEnvelopeSchema>;

/** `app.store.authorize` (Easy Mode). */
export const storeAuthorizeDataSchema = z.looseObject({
  access_token: z.string().min(10).max(4096),
  refresh_token: z.string().min(10).max(4096).optional().nullable(),
  /** Docs are inconsistent: sometimes a unix timestamp, sometimes a lifetime in seconds. See resolveExpiry(). */
  expires: z.union([z.number().int().positive(), z.string().regex(/^\d+$/).transform(Number)]),
  scope: z.string().max(4096).default(""),
  token_type: z.string().max(32).default("bearer"),
});
export type StoreAuthorizeData = z.infer<typeof storeAuthorizeDataSchema>;

export const appInstalledDataSchema = z.looseObject({
  app_name: z.string().optional(),
  app_scopes: z.array(z.string()).optional(),
  installation_date: z.string().optional(),
  store_type: z.string().optional(),
});

export const appSettingsUpdatedDataSchema = z.looseObject({
  settings: z.record(z.string(), z.unknown()).default({}),
});

/** OAuth token endpoint response (refresh grant uses `expires_in`, initial exchange uses `expires`). */
export const tokenResponseSchema = z.looseObject({
  access_token: z.string().min(10),
  refresh_token: z.string().min(10).optional().nullable(),
  expires_in: z.number().int().positive().optional(),
  expires: z.number().int().positive().optional(),
  scope: z.string().default(""),
  token_type: z.string().default("bearer"),
});

const UNIX_TS_THRESHOLD = 1_000_000_000; // ~2001-09-09; anything above is an absolute timestamp.

/** Converts Salla's `expires`/`expires_in` into an absolute Date. */
export function resolveExpiry(value: number, now: Date = new Date()): Date {
  if (value > UNIX_TS_THRESHOLD) return new Date(value * 1000);
  return new Date(now.getTime() + value * 1000);
}

/**
 * Parses Salla's `created_at` ("2022-12-31 12:31:25" or an RFC-2822-ish string).
 * The zone of the "YYYY-MM-DD HH:mm:ss" form is not documented; it's read as UTC.
 * We only use it to order lifecycle events from the same source, so a constant offset is harmless.
 */
export function parseSallaTimestamp(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const plain = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(value.trim());
  const ms = plain
    ? Date.UTC(+plain[1], +plain[2] - 1, +plain[3], +plain[4], +plain[5], +plain[6])
    : Date.parse(value.replace(/\s*\(.*\)$/, ""));
  return Number.isFinite(ms) ? new Date(ms) : undefined;
}
