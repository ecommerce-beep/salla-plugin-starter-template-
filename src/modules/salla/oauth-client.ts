import { resolveExpiry, tokenResponseSchema } from "./salla.schemas";

/**
 * Salla OAuth token endpoint client (refresh grant).
 * Endpoint: POST {accounts}/oauth2/token  (https://docs.salla.dev/doc-421118)
 *
 * The docs do not render the refresh body parameters; this uses the standard
 * OAuth 2.0 refresh grant (RFC 6749 §6), form-encoded. Verify against a Demo Store.
 *
 * NEVER call this directly from business code: refresh tokens are single-use and
 * concurrent use revokes the whole grant. Go through CredentialService, which
 * serialises refreshes with a database lease.
 */

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scope: string;
  tokenType: string;
}

export type OAuthErrorKind =
  /** The grant is dead (revoked/used/expired). Only a re-install/re-authorize fixes it. */
  | "invalid_grant"
  /** Wrong client id/secret: an operator configuration problem. */
  | "invalid_client"
  /** Network failure, timeout, 5xx or 429. The token MAY have been consumed if the request reached Salla. */
  | "transient";

export class SallaOAuthError extends Error {
  constructor(
    readonly kind: OAuthErrorKind,
    readonly status: number | undefined,
    message: string,
  ) {
    super(message);
    this.name = "SallaOAuthError";
  }
}

export interface OAuthClientOptions {
  accountsBaseUrl: string;
  clientId: string;
  clientSecret: string;
  timeoutMs: number;
  fetch?: typeof fetch;
  now?: () => Date;
}

export function createOAuthClient(options: OAuthClientOptions) {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());

  return {
    async refresh(refreshToken: string): Promise<TokenSet> {
      const body = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: options.clientId,
        client_secret: options.clientSecret,
      });

      let response: Response;
      try {
        response = await doFetch(`${options.accountsBaseUrl}/oauth2/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
          body,
          signal: AbortSignal.timeout(options.timeoutMs),
          cache: "no-store",
        });
      } catch {
        throw new SallaOAuthError("transient", undefined, "Token endpoint unreachable or timed out");
      }

      const text = await response.text();
      let payload: unknown;
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const code = typeof payload === "object" && payload && "error" in payload ? String((payload as { error: unknown }).error) : "";
        if (response.status >= 500 || response.status === 429) {
          throw new SallaOAuthError("transient", response.status, `Token endpoint returned ${response.status}`);
        }
        if (code === "invalid_client" || response.status === 401) {
          throw new SallaOAuthError("invalid_client", response.status, "Token endpoint rejected client credentials");
        }
        // invalid_grant / invalid_request / anything else 4xx => the refresh token is unusable.
        throw new SallaOAuthError("invalid_grant", response.status, `Token refresh rejected (${code || response.status})`);
      }

      const parsed = tokenResponseSchema.safeParse(payload);
      if (!parsed.success) {
        throw new SallaOAuthError("transient", response.status, "Token endpoint returned an unexpected body");
      }
      const t = parsed.data;
      const lifetime = t.expires_in ?? t.expires ?? 14 * 24 * 3600;
      return {
        accessToken: t.access_token,
        // Salla rotates refresh tokens; if none is returned we must not reuse the old one.
        refreshToken: t.refresh_token ?? null,
        expiresAt: resolveExpiry(lifetime, now()),
        scope: t.scope,
        tokenType: t.token_type,
      };
    },
  };
}

export type OAuthClient = ReturnType<typeof createOAuthClient>;
