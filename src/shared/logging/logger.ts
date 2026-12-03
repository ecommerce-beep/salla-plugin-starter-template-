/**
 * Minimal structured JSON logger with recursive secret redaction.
 * One JSON object per line keeps logs parseable by any hosting platform.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const SENSITIVE_KEY = /(token|secret|password|passwd|authorization|signature|cookie|api[-_]?key|client[-_]?secret|credential)/i;
// Long opaque strings that look like bearer/OAuth tokens (e.g. "ory_at_...", JWTs).
const TOKEN_LIKE = /\b(ory_(at|rt)_[A-Za-z0-9._-]+|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|Bearer\s+[A-Za-z0-9._~+/=-]{16,})/g;
export const REDACTED = "[REDACTED]";

/** Redacts secrets for logging (and truncates deep/large structures unless `truncate` is false). */
export function redact(value: unknown, depth = 0, truncate = true): unknown {
  if (truncate && depth > 8) return "[Truncated]";
  if (typeof value === "string") return value.replace(TOKEN_LIKE, REDACTED);
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redact(value.message, depth + 1, truncate),
      ...(value.cause ? { cause: redact(value.cause, depth + 1, truncate) } : {}),
    };
  }
  if (Array.isArray(value)) return (truncate ? value.slice(0, 50) : value).map((v) => redact(v, depth + 1, truncate));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY.test(k) ? REDACTED : redact(v, depth + 1, truncate);
    }
    return out;
  }
  return value;
}

/** Removes secrets from data that will be persisted, without truncating it. */
export const stripSecrets = (value: unknown): unknown => redact(value, 0, false);

export interface Logger {
  debug(msg: string, ctx?: Record<string, unknown>): void;
  info(msg: string, ctx?: Record<string, unknown>): void;
  warn(msg: string, ctx?: Record<string, unknown>): void;
  error(msg: string, ctx?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

type Sink = (level: LogLevel, line: string) => void;

const defaultSink: Sink = (level, line) => {
  if (level === "error" || level === "warn") process.stderr.write(line + "\n");
  else process.stdout.write(line + "\n");
};

export function createLogger(options: { level?: LogLevel; bindings?: Record<string, unknown>; sink?: Sink } = {}): Logger {
  const min = ORDER[options.level ?? ((process.env.LOG_LEVEL as LogLevel) || "info")] ?? ORDER.info;
  const bindings = options.bindings ?? {};
  const sink = options.sink ?? defaultSink;

  const write = (level: LogLevel, msg: string, ctx?: Record<string, unknown>) => {
    if (ORDER[level] < min) return;
    const entry = redact({ time: new Date().toISOString(), level, msg, ...bindings, ...ctx });
    sink(level, JSON.stringify(entry));
  };

  return {
    debug: (m, c) => write("debug", m, c),
    info: (m, c) => write("info", m, c),
    warn: (m, c) => write("warn", m, c),
    error: (m, c) => write("error", m, c),
    child: (b) => createLogger({ ...options, bindings: { ...bindings, ...b } }),
  };
}

export const logger = createLogger();
