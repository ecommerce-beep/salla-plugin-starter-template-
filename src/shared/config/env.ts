import { z } from "zod";

/**
 * Centralised, validated configuration.
 *
 * Nothing is read at import time: `next build` and unit tests must work without
 * real credentials. Each feature asks for what it needs (`getConfig().salla`, ...)
 * and gets a clear ConfigError naming only the missing variable(s), never values.
 */

const booleanString = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  DATABASE_URL: optionalString,
  APP_URL: optionalString,

  SALLA_CLIENT_ID: optionalString,
  SALLA_CLIENT_SECRET: optionalString,
  SALLA_WEBHOOK_SECRET: optionalString,
  SALLA_WEBHOOK_SECURITY_STRATEGY: z.enum(["signature", "token"]).default("signature"),
  SALLA_API_BASE_URL: z.url().default("https://api.salla.dev/admin/v2"),
  SALLA_ACCOUNTS_BASE_URL: z.url().default("https://accounts.salla.sa"),
  SALLA_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),

  TOKEN_ENCRYPTION_KEYS: optionalString,
  TOKEN_ENCRYPTION_ACTIVE_KEY_ID: optionalString,

  SESSION_SECRET: optionalString,
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),
  /** "none" is required when the dashboard is rendered inside Salla's iframe (needs HTTPS). */
  SESSION_COOKIE_SAMESITE: z.enum(["lax", "strict", "none"]).default("lax"),
  DASHBOARD_DEV_LOGIN: booleanString,

  CRON_SECRET: optionalString,
  WEBHOOK_MAX_BODY_BYTES: z.coerce.number().int().min(1024).max(10 * 1024 * 1024).default(1024 * 1024),
});

export type RawEnv = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  constructor(
    message: string,
    readonly missing: string[] = [],
  ) {
    super(message);
    this.name = "ConfigError";
  }
}

export interface EncryptionKeyring {
  activeKeyId: string;
  keys: Map<string, Buffer>;
}

export interface AppConfig {
  env: RawEnv;
  isProduction: boolean;
  /** Throws ConfigError if DATABASE_URL is missing. */
  readonly databaseUrl: string;
  readonly appUrl: URL;
  readonly salla: {
    clientId: string;
    clientSecret: string;
    apiBaseUrl: string;
    accountsBaseUrl: string;
    timeoutMs: number;
  };
  readonly webhook: {
    secret: string;
    strategy: "signature" | "token";
    maxBodyBytes: number;
  };
  readonly encryption: EncryptionKeyring;
  readonly session: {
    secret: string;
    ttlHours: number;
    sameSite: "lax" | "strict" | "none";
    secureCookie: boolean;
    devLoginEnabled: boolean;
  };
  readonly cronSecret: string | undefined;
}

function need<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new ConfigError(`Missing required environment variable: ${name}`, [name]);
  }
  return value;
}

export function parseEncryptionKeys(raw: string | undefined, activeKeyId: string | undefined): EncryptionKeyring {
  const keysRaw = need(raw, "TOKEN_ENCRYPTION_KEYS");
  const keys = new Map<string, Buffer>();
  for (const entry of keysRaw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const sep = entry.indexOf(":");
    if (sep <= 0) {
      throw new ConfigError("TOKEN_ENCRYPTION_KEYS entries must look like <keyId>:<base64 32-byte key>");
    }
    const id = entry.slice(0, sep);
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) {
      throw new ConfigError("TOKEN_ENCRYPTION_KEYS key ids may only contain letters, digits, '_' and '-'");
    }
    const key = Buffer.from(entry.slice(sep + 1), "base64");
    if (key.length !== 32) {
      throw new ConfigError(`Encryption key "${id}" must decode to exactly 32 bytes`);
    }
    if (keys.has(id)) throw new ConfigError(`Duplicate encryption key id "${id}"`);
    keys.set(id, key);
  }
  if (keys.size === 0) throw new ConfigError("TOKEN_ENCRYPTION_KEYS is empty", ["TOKEN_ENCRYPTION_KEYS"]);
  const active = activeKeyId ?? [...keys.keys()].at(-1)!;
  if (!keys.has(active)) {
    throw new ConfigError(`TOKEN_ENCRYPTION_ACTIVE_KEY_ID "${active}" is not present in TOKEN_ENCRYPTION_KEYS`);
  }
  return { activeKeyId: active, keys };
}

export function buildConfig(source: Record<string, string | undefined>): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join("."));
    throw new ConfigError(`Invalid environment configuration: ${fields.join(", ")}`, fields);
  }
  const env = parsed.data;
  const isProduction = env.NODE_ENV === "production";
  const memo = new Map<string, unknown>();
  const once = <T>(key: string, fn: () => T): T => {
    if (!memo.has(key)) memo.set(key, fn());
    return memo.get(key) as T;
  };

  return {
    env,
    isProduction,
    get databaseUrl() {
      return need(env.DATABASE_URL, "DATABASE_URL");
    },
    get appUrl() {
      return once("appUrl", () => {
        const url = new URL(need(env.APP_URL, "APP_URL"));
        if (isProduction && url.protocol !== "https:") {
          throw new ConfigError("APP_URL must use https in production", ["APP_URL"]);
        }
        return url;
      });
    },
    get salla() {
      return {
        clientId: need(env.SALLA_CLIENT_ID, "SALLA_CLIENT_ID"),
        clientSecret: need(env.SALLA_CLIENT_SECRET, "SALLA_CLIENT_SECRET"),
        apiBaseUrl: env.SALLA_API_BASE_URL.replace(/\/+$/, ""),
        accountsBaseUrl: env.SALLA_ACCOUNTS_BASE_URL.replace(/\/+$/, ""),
        timeoutMs: env.SALLA_API_TIMEOUT_MS,
      };
    },
    get webhook() {
      const secret = need(env.SALLA_WEBHOOK_SECRET, "SALLA_WEBHOOK_SECRET");
      if (secret.length < 16) {
        throw new ConfigError("SALLA_WEBHOOK_SECRET looks too short", ["SALLA_WEBHOOK_SECRET"]);
      }
      return { secret, strategy: env.SALLA_WEBHOOK_SECURITY_STRATEGY, maxBodyBytes: env.WEBHOOK_MAX_BODY_BYTES };
    },
    get encryption() {
      return once("encryption", () => parseEncryptionKeys(env.TOKEN_ENCRYPTION_KEYS, env.TOKEN_ENCRYPTION_ACTIVE_KEY_ID));
    },
    get session() {
      const secret = need(env.SESSION_SECRET, "SESSION_SECRET");
      if (secret.length < 32) {
        throw new ConfigError("SESSION_SECRET must be at least 32 characters", ["SESSION_SECRET"]);
      }
      if (isProduction && env.DASHBOARD_DEV_LOGIN) {
        throw new ConfigError("DASHBOARD_DEV_LOGIN must not be enabled in production", ["DASHBOARD_DEV_LOGIN"]);
      }
      return {
        secret,
        ttlHours: env.SESSION_TTL_HOURS,
        sameSite: env.SESSION_COOKIE_SAMESITE,
        // SameSite=None is only accepted by browsers together with Secure.
        secureCookie: isProduction || env.SESSION_COOKIE_SAMESITE === "none",
        devLoginEnabled: env.DASHBOARD_DEV_LOGIN && !isProduction,
      };
    },
    get cronSecret() {
      return env.CRON_SECRET;
    },
  };
}

let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  cached ??= buildConfig(process.env);
  return cached;
}

/** Test helper: forget cached config after mutating process.env. */
export function resetConfigForTests(): void {
  cached = undefined;
}
