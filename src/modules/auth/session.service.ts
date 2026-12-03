import type { Db, Tx } from "@/server/db/client";
import { hmacSha256Hex, randomToken, safeEqual, sha256Hex } from "@/server/security/tokens";
import { AppError } from "@/shared/errors/app-error";

/**
 * Dashboard sessions.
 *
 * A session is a random 256-bit token in an HTTP-only cookie; only its SHA-256 is stored.
 * Sessions are server-side, so they can be revoked (logout, uninstall) immediately.
 *
 * IMPORTANT: a Salla OAuth access token is NOT a dashboard login. Holding tokens for
 * a store says nothing about who is looking at the dashboard. A session may only be
 * created by a verified mechanism:
 *   - "dev-login-link": a one-time link printed by the server CLI (development only)
 *   - "salla-embedded": verification of Salla's embedded-app token (NOT implemented, see salla-embedded.ts)
 */

export interface ResolvedSession {
  sessionId: string;
  merchantId: string;
  sallaMerchantId: bigint;
  method: string;
  expiresAt: Date;
}

export interface SessionServiceOptions {
  db: Db;
  secret: () => string;
  ttlHours: () => number;
  now?: () => Date;
  loginTokenTtlMs?: number;
}

export function createSessionService(options: SessionServiceOptions) {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const loginTtl = options.loginTokenTtlMs ?? 10 * 60_000;

  async function createSession(tx: Tx, merchantId: string, method: string) {
    const token = randomToken();
    const expiresAt = new Date(now().getTime() + options.ttlHours() * 3600_000);
    const session = await tx.dashboardSession.create({
      data: { tokenHash: sha256Hex(token), merchantId, method, expiresAt },
      select: { id: true },
    });
    return { token, sessionId: session.id, expiresAt };
  }

  return {
    createSession,

    /** Issues a one-time login token for an ACTIVE merchant. */
    async createLoginToken(sallaMerchantId: bigint) {
      const merchant = await db.merchant.findUnique({ where: { sallaMerchantId }, select: { id: true, status: true } });
      if (!merchant || merchant.status !== "ACTIVE") throw new AppError("not_found", "No active installation for this merchant");
      const token = randomToken();
      const expiresAt = new Date(now().getTime() + loginTtl);
      await db.dashboardLoginToken.create({ data: { tokenHash: sha256Hex(token), merchantId: merchant.id, expiresAt } });
      return { token, expiresAt };
    },

    /** Atomically consumes a login token (single use) and creates a session. */
    async consumeLoginToken(token: string) {
      if (!/^[A-Za-z0-9_-]{20,128}$/.test(token)) throw new AppError("unauthorized", "Invalid or expired login link");
      return db.$transaction(async (tx) => {
        const t = now();
        const login = await tx.dashboardLoginToken.findUnique({
          where: { tokenHash: sha256Hex(token) },
          include: { merchant: { select: { status: true } } },
        });
        if (!login || login.merchant.status !== "ACTIVE") throw new AppError("unauthorized", "Invalid or expired login link");
        const claimed = await tx.dashboardLoginToken.updateMany({
          where: { id: login.id, usedAt: null, expiresAt: { gt: t } },
          data: { usedAt: t },
        });
        if (claimed.count !== 1) throw new AppError("unauthorized", "Invalid or expired login link");
        return createSession(tx, login.merchantId, "dev-login-link");
      });
    },

    async resolve(token: string | undefined): Promise<ResolvedSession | null> {
      if (!token || token.length > 128) return null;
      const s = await db.dashboardSession.findUnique({
        where: { tokenHash: sha256Hex(token) },
        include: { merchant: { select: { status: true, sallaMerchantId: true } } },
      });
      if (!s || s.revokedAt || s.expiresAt.getTime() <= now().getTime() || s.merchant.status !== "ACTIVE") return null;
      return { sessionId: s.id, merchantId: s.merchantId, sallaMerchantId: s.merchant.sallaMerchantId, method: s.method, expiresAt: s.expiresAt };
    },

    async revoke(token: string) {
      await db.dashboardSession.updateMany({ where: { tokenHash: sha256Hex(token), revokedAt: null }, data: { revokedAt: now() } });
    },

    /** CSRF token bound to the session (HMAC), so it can't be reused across sessions. */
    csrfTokenFor(sessionId: string) {
      return hmacSha256Hex(options.secret(), `csrf:${sessionId}`);
    },

    verifyCsrf(sessionId: string, provided: string | null) {
      return !!provided && safeEqual(provided, hmacSha256Hex(options.secret(), `csrf:${sessionId}`));
    },
  };
}

export type SessionService = ReturnType<typeof createSessionService>;
