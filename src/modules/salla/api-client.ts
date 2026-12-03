import type { Logger } from "@/shared/logging/logger";

/**
 * Centralised, server-only client for the Salla Merchant API
 * (base https://api.salla.dev/admin/v2, Authorization: Bearer <token>).
 *
 * - Always resolves the token for the given merchant via `tokens` (never accepts a raw token from callers).
 * - Per-request timeout.
 * - 429: waits for Retry-After / X-RateLimit-Reset (capped) and retries, for any method
 *   (a 429 means the request was not processed).
 * - 5xx / network errors: retried only for idempotent methods (GET/HEAD).
 * - 401: forces one token refresh, then retries once.
 * - Logs method, path and status only. Never headers, tokens or bodies.
 */

export interface TokenProvider {
  getAccessToken(merchantId: string): Promise<string>;
  /** Called after a 401. Must refresh only if the rejected token is still the current one. */
  forceRefresh(merchantId: string, rejectedToken: string): Promise<string>;
}

export interface SallaApiErrorBody {
  status?: number;
  success?: boolean;
  error?: { code?: string | number; message?: string; fields?: Record<string, unknown> };
}

export class SallaApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, unknown>,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "SallaApiError";
  }
  get isRateLimited() {
    return this.status === 429;
  }
}

export interface SallaRequest {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
}

export interface SallaPagination {
  count?: number;
  total?: number;
  perPage?: number;
  currentPage?: number;
  totalPages?: number;
  links?: { next?: string | null; previous?: string | null } | unknown[];
}

export interface SallaListResponse<T> {
  status?: number;
  success?: boolean;
  data: T[];
  pagination?: SallaPagination;
}

export interface ApiClientOptions {
  baseUrl: string;
  tokens: TokenProvider;
  timeoutMs: number;
  logger: Logger;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  /** Upper bound for a single back-off wait. */
  maxRetryDelayMs?: number;
}

const IDEMPOTENT = new Set(["GET", "HEAD"]);

function retryDelayMs(response: Response | undefined, attempt: number, cap: number): number {
  const retryAfter = response?.headers.get("retry-after");
  if (retryAfter && /^\d+$/.test(retryAfter)) return Math.min(Number(retryAfter) * 1000, cap);
  const reset = response?.headers.get("x-ratelimit-reset");
  if (reset && /^\d+$/.test(reset)) {
    const ms = Number(reset) * 1000 - Date.now();
    if (ms > 0) return Math.min(ms, cap);
  }
  // Exponential back-off with jitter: 0.5s, 1s, 2s ...
  return Math.min(500 * 2 ** attempt + Math.floor(Math.random() * 250), cap);
}

export function createSallaApiClient(options: ApiClientOptions) {
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const maxRetries = options.maxRetries ?? 3;
  const cap = options.maxRetryDelayMs ?? 30_000;
  const base = options.baseUrl.replace(/\/+$/, "");

  function buildUrl(path: string, query?: SallaRequest["query"]): URL {
    // Only relative API paths or absolute URLs on the configured API origin are allowed (no SSRF via `links.next`).
    const url = /^https?:\/\//i.test(path) ? new URL(path) : new URL(`${base}/${path.replace(/^\/+/, "")}`);
    if (url.origin !== new URL(base).origin) throw new Error("Refusing to call a non-Salla API origin");
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    return url;
  }

  async function toError(response: Response): Promise<SallaApiError> {
    let body: SallaApiErrorBody = {};
    try {
      body = (await response.json()) as SallaApiErrorBody;
    } catch {
      /* non-JSON error body */
    }
    const retryAfter = Number(response.headers.get("retry-after"));
    return new SallaApiError(
      response.status,
      String(body.error?.code ?? response.status),
      body.error?.message ?? `Salla API request failed with status ${response.status}`,
      body.error?.fields,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }

  async function request<T>(merchantId: string, req: SallaRequest): Promise<T> {
    const method = req.method ?? "GET";
    const url = buildUrl(req.path, req.query);
    let token = await options.tokens.getAccessToken(merchantId);
    let refreshedAfter401 = false;
    const log = options.logger.child({ merchantId, method, path: url.pathname });

    for (let attempt = 0; ; attempt++) {
      let response: Response | undefined;
      try {
        response = await doFetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            ...(req.body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
          signal: AbortSignal.timeout(options.timeoutMs),
          cache: "no-store",
        });
      } catch (err) {
        if (IDEMPOTENT.has(method) && attempt < maxRetries) {
          log.warn("salla api network error, retrying", { attempt, err: err instanceof Error ? err.name : "unknown" });
          await sleep(retryDelayMs(undefined, attempt, cap));
          continue;
        }
        throw new SallaApiError(0, "network_error", "Salla API unreachable or timed out");
      }

      if (response.ok) {
        log.debug("salla api ok", { status: response.status });
        if (response.status === 204) return undefined as T;
        return (await response.json()) as T;
      }

      if (response.status === 401 && !refreshedAfter401) {
        refreshedAfter401 = true;
        log.info("salla api 401, refreshing token once");
        token = await options.tokens.forceRefresh(merchantId, token);
        continue;
      }

      const retryable = response.status === 429 || (response.status >= 500 && IDEMPOTENT.has(method));
      if (retryable && attempt < maxRetries) {
        const delay = retryDelayMs(response, attempt, cap);
        log.warn("salla api retryable status", { status: response.status, attempt, delayMs: delay });
        await response.body?.cancel().catch(() => undefined);
        await sleep(delay);
        continue;
      }

      log.warn("salla api error", { status: response.status });
      throw await toError(response);
    }
  }

  /** Iterates every item of a paginated list endpoint. */
  async function* paginate<T>(merchantId: string, path: string, query: SallaRequest["query"] = {}, maxPages = 1000): AsyncGenerator<T> {
    let page = Number(query.page ?? 1);
    for (let i = 0; i < maxPages; i++) {
      const res = await request<SallaListResponse<T>>(merchantId, { path, query: { ...query, page } });
      for (const item of res.data ?? []) yield item;
      const p = res.pagination;
      const next = p && !Array.isArray(p.links) ? (p.links as { next?: string | null } | undefined)?.next : undefined;
      const hasMore = p?.currentPage !== undefined && p.totalPages !== undefined ? p.currentPage < p.totalPages : Boolean(next);
      if (!hasMore || (res.data ?? []).length === 0) return;
      page = (p?.currentPage ?? page) + 1;
    }
  }

  return { request, paginate };
}

export type SallaApiClient = ReturnType<typeof createSallaApiClient>;
