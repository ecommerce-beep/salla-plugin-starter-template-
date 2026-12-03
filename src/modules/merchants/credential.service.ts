import { randomUUID } from "node:crypto";
import type { Db, Tx } from "@/server/db/client";
import type { Encryptor } from "@/server/security/encryption";
import { AppError } from "@/shared/errors/app-error";
import type { Logger } from "@/shared/logging/logger";
import { SallaOAuthError, type OAuthClient, type TokenSet } from "@/modules/salla/oauth-client";
import type { TokenProvider } from "@/modules/salla/api-client";

/**
 * Owns OAuth credentials: encryption at rest, expiry, and SAFE refresh.
 *
 * Salla refresh tokens are single-use; using one twice revokes the grant and forces
 * the merchant to reinstall. So across every process and instance, at most one
 * refresh per merchant may be in flight. This is enforced with a lease stored on the
 * credential row (atomic conditional UPDATE), plus a `version` counter so waiters
 * can tell that someone else already refreshed and simply re-read the new token.
 */

export interface CredentialServiceOptions {
  db: Db;
  encryptor: Encryptor;
  /** Lazily resolved so that reading/storing tokens works without Salla client credentials configured. */
  oauth: () => OAuthClient;
  logger: Logger;
  now?: () => Date;
  /** Refresh this long before expiry. */
  refreshSkewMs?: number;
  /** Lease length. Must comfortably exceed the token endpoint timeout. */
  leaseMs?: number;
  /** How long a caller waits for another process's refresh before giving up. */
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const ctx = (merchantId: string, field: "access_token" | "refresh_token") => `merchant:${merchantId}:${field}`;

export function createCredentialService(options: CredentialServiceOptions) {
  const { db, encryptor, logger } = options;
  const now = options.now ?? (() => new Date());
  const skew = options.refreshSkewMs ?? 5 * 60_000;
  const leaseMs = options.leaseMs ?? 60_000;
  const waitTimeoutMs = options.waitTimeoutMs ?? 30_000;
  const pollMs = options.pollIntervalMs ?? 250;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  const encryptTokens = (merchantId: string, t: Pick<TokenSet, "accessToken" | "refreshToken">) => ({
    accessTokenEncrypted: encryptor.encrypt(t.accessToken, ctx(merchantId, "access_token")),
    refreshTokenEncrypted: t.refreshToken ? encryptor.encrypt(t.refreshToken, ctx(merchantId, "refresh_token")) : null,
    encryptionKeyId: encryptor.activeKeyId,
  });

  async function loadActive(merchantId: string) {
    const credential = await db.oAuthCredential.findUnique({
      where: { merchantId },
      include: { merchant: { select: { status: true } } },
    });
    if (!credential || credential.merchant.status !== "ACTIVE") {
      throw new AppError("reauthorization_required", "The app is not authorized for this store");
    }
    if (credential.status === "REAUTH_REQUIRED") {
      throw new AppError("reauthorization_required", "The store must re-authorize the app");
    }
    return credential;
  }

  /** Stores tokens from `app.store.authorize` (or a manual re-authorization). Runs inside the caller's transaction. */
  async function storeAuthorization(tx: Tx, merchantId: string, tokens: TokenSet): Promise<void> {
    const data = {
      ...encryptTokens(merchantId, tokens),
      tokenType: tokens.tokenType,
      scope: tokens.scope,
      accessTokenExpiresAt: tokens.expiresAt,
      status: "ACTIVE" as const,
      refreshLockOwner: null,
      refreshLockExpiresAt: null,
      refreshFailureCount: 0,
      lastRefreshError: null,
    };
    await tx.oAuthCredential.upsert({
      where: { merchantId },
      create: { merchantId, ...data },
      update: { ...data, version: { increment: 1 } },
    });
  }

  async function getAccessToken(merchantId: string): Promise<string> {
    const credential = await loadActive(merchantId);
    if (credential.accessTokenExpiresAt.getTime() - skew > now().getTime()) {
      return encryptor.decrypt(credential.accessTokenEncrypted, ctx(merchantId, "access_token"));
    }
    return refresh(merchantId, credential.version);
  }

  async function forceRefresh(merchantId: string, rejectedToken: string): Promise<string> {
    const credential = await loadActive(merchantId);
    const current = encryptor.decrypt(credential.accessTokenEncrypted, ctx(merchantId, "access_token"));
    if (current !== rejectedToken) return current; // someone already replaced it
    return refresh(merchantId, credential.version);
  }

  /**
   * Refreshes the token that was current at `observedVersion`.
   * Exactly one caller acquires the lease; everyone else waits and then reads the result.
   */
  async function refresh(merchantId: string, observedVersion: number): Promise<string> {
    // Resolve the OAuth client first: a missing SALLA_CLIENT_ID/SECRET surfaces as a
    // ConfigError (503) before any lease is taken or any refresh token is touched.
    const oauth = options.oauth();
    const owner = randomUUID();
    const deadline = now().getTime() + waitTimeoutMs;

    for (;;) {
      const t = now();
      const acquired = await db.oAuthCredential.updateMany({
        where: {
          merchantId,
          status: "ACTIVE",
          version: observedVersion,
          OR: [{ refreshLockExpiresAt: null }, { refreshLockExpiresAt: { lt: t } }],
        },
        data: { refreshLockOwner: owner, refreshLockExpiresAt: new Date(t.getTime() + leaseMs) },
      });
      if (acquired.count === 1) break;

      const latest = await loadActive(merchantId);
      if (latest.version !== observedVersion) {
        // Another process finished the refresh while we waited.
        return encryptor.decrypt(latest.accessTokenEncrypted, ctx(merchantId, "access_token"));
      }
      if (now().getTime() > deadline) {
        throw new AppError("upstream_error", "Timed out waiting for a concurrent token refresh");
      }
      await sleep(pollMs);
    }

    const log = logger.child({ merchantId, op: "token_refresh" });
    const locked = await db.oAuthCredential.findUniqueOrThrow({ where: { merchantId } });
    const releaseWith = (data: Record<string, unknown>) =>
      db.oAuthCredential.updateMany({
        where: { merchantId, refreshLockOwner: owner },
        data: { refreshLockOwner: null, refreshLockExpiresAt: null, ...data },
      });

    if (!locked.refreshTokenEncrypted) {
      await releaseWith({ status: "REAUTH_REQUIRED", lastRefreshError: "no_refresh_token" });
      throw new AppError("reauthorization_required", "No refresh token stored (is the offline_access scope enabled?)");
    }
    const refreshToken = encryptor.decrypt(locked.refreshTokenEncrypted, ctx(merchantId, "refresh_token"));

    let tokens: TokenSet;
    try {
      tokens = await oauth.refresh(refreshToken);
    } catch (err) {
      if (err instanceof SallaOAuthError && err.kind === "invalid_grant") {
        log.warn("refresh token rejected; re-authorization required", { status: err.status });
        await releaseWith({ status: "REAUTH_REQUIRED", lastRefreshError: "invalid_grant", refreshFailureCount: { increment: 1 } });
        throw new AppError("reauthorization_required", "The store must re-authorize the app");
      }
      const code = err instanceof SallaOAuthError ? err.kind : "unexpected";
      log.error("token refresh failed", { code, status: err instanceof SallaOAuthError ? err.status : undefined });
      await releaseWith({ lastRefreshError: code, refreshFailureCount: { increment: 1 } });
      throw new AppError("upstream_error", "Could not refresh the Salla access token", { cause: err });
    }

    const written = await db.oAuthCredential.updateMany({
      where: { merchantId, refreshLockOwner: owner },
      data: {
        ...encryptTokens(merchantId, tokens),
        // Keep the previous refresh token only if Salla did not issue a new one AND did not rotate (defensive).
        ...(tokens.refreshToken ? {} : { refreshTokenEncrypted: null }),
        tokenType: tokens.tokenType,
        scope: tokens.scope || locked.scope,
        accessTokenExpiresAt: tokens.expiresAt,
        version: { increment: 1 },
        refreshLockOwner: null,
        refreshLockExpiresAt: null,
        lastRefreshedAt: now(),
        refreshFailureCount: 0,
        lastRefreshError: null,
      },
    });
    if (written.count !== 1) {
      // Our lease expired mid-refresh (should not happen with leaseMs >> timeout). Surface loudly.
      log.error("refresh lease lost before tokens were saved");
      throw new AppError("upstream_error", "Token refresh lease lost");
    }
    log.info("token refreshed", { expiresAt: tokens.expiresAt.toISOString() });
    return tokens.accessToken;
  }

  /** Connection status for dashboards: safe DTO, never token material. */
  async function getStatus(merchantId: string) {
    const c = await db.oAuthCredential.findUnique({
      where: { merchantId },
      select: { status: true, scope: true, accessTokenExpiresAt: true, lastRefreshedAt: true, lastRefreshError: true, refreshTokenEncrypted: true },
    });
    if (!c) return null;
    return {
      status: c.status,
      scopes: c.scope.split(/\s+/).filter(Boolean),
      accessTokenExpiresAt: c.accessTokenExpiresAt.toISOString(),
      lastRefreshedAt: c.lastRefreshedAt?.toISOString() ?? null,
      lastRefreshError: c.lastRefreshError,
      canRefresh: c.refreshTokenEncrypted !== null,
    };
  }

  const tokenProvider: TokenProvider = { getAccessToken, forceRefresh };

  return { storeAuthorization, getAccessToken, forceRefresh, getStatus, tokenProvider };
}

export type CredentialService = ReturnType<typeof createCredentialService>;
