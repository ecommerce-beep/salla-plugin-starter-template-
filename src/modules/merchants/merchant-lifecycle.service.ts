import type { Tx } from "@/server/db/client";
import type { Prisma } from "@/generated/prisma/client";
import type { TokenSet } from "@/modules/salla/oauth-client";
import type { CredentialService } from "./credential.service";

/**
 * Applies Salla app lifecycle events to merchant state. Every method runs inside
 * the transaction that also records the webhook event, so "event recorded" and
 * "state changed" are atomic.
 *
 * Ordering: Salla retries failed deliveries ~5 minutes apart, so an old
 * `app.uninstalled` can arrive after a newer re-install. `lastLifecycleEventAt`
 * stores the event time of the newest applied lifecycle event; older ones are skipped.
 */

export type LifecycleOutcome = "applied" | "stale";

const isStale = (last: Date | null | undefined, eventAt: Date | undefined) =>
  !!last && !!eventAt && eventAt.getTime() < last.getTime();

export function createMerchantLifecycleService(deps: { credentials: CredentialService; now?: () => Date }) {
  const now = deps.now ?? (() => new Date());

  async function ensureMerchant(tx: Tx, sallaMerchantId: bigint) {
    return tx.merchant.upsert({
      where: { sallaMerchantId },
      create: { sallaMerchantId, status: "ACTIVE", installedAt: now() },
      update: {},
    });
  }

  return {
    ensureMerchant,

    async findMerchantId(tx: Tx, sallaMerchantId: bigint): Promise<string | null> {
      const m = await tx.merchant.findUnique({ where: { sallaMerchantId }, select: { id: true } });
      return m?.id ?? null;
    },

    /** `app.store.authorize`: store (encrypted) tokens and mark the merchant active. */
    async authorize(tx: Tx, sallaMerchantId: bigint, tokens: TokenSet, eventAt: Date | undefined) {
      const merchant = await ensureMerchant(tx, sallaMerchantId);
      if (isStale(merchant.lastLifecycleEventAt, eventAt)) return { merchantId: merchant.id, outcome: "stale" as LifecycleOutcome };

      await tx.merchant.update({
        where: { id: merchant.id },
        data: {
          status: "ACTIVE",
          uninstalledAt: null,
          installedAt: merchant.status === "UNINSTALLED" || !merchant.installedAt ? now() : merchant.installedAt,
          lastLifecycleEventAt: eventAt ?? now(),
        },
      });
      await deps.credentials.storeAuthorization(tx, merchant.id, tokens);
      await tx.merchantSettings.upsert({ where: { merchantId: merchant.id }, create: { merchantId: merchant.id }, update: {} });
      return { merchantId: merchant.id, outcome: "applied" as LifecycleOutcome };
    },

    /** `app.installed` / `app.updated`: metadata only. Tokens arrive separately via `app.store.authorize`. */
    async recordInstallMetadata(tx: Tx, sallaMerchantId: bigint, meta: { appScopes?: string[]; storeType?: string }) {
      const merchant = await ensureMerchant(tx, sallaMerchantId);
      await tx.merchant.update({
        where: { id: merchant.id },
        data: {
          ...(meta.appScopes ? { appScopes: meta.appScopes } : {}),
          ...(meta.storeType ? { storeType: meta.storeType } : {}),
        },
      });
      return { merchantId: merchant.id, outcome: "applied" as LifecycleOutcome };
    },

    /**
     * `app.uninstalled`: delete credentials (they are revoked anyway and must not linger),
     * revoke dashboard sessions and login links, cancel pending jobs. Settings are kept so a
     * re-install restores them; delete them here instead if your data-retention policy requires.
     */
    async uninstall(tx: Tx, sallaMerchantId: bigint, eventAt: Date | undefined) {
      const merchant = await tx.merchant.findUnique({ where: { sallaMerchantId } });
      if (!merchant) return { merchantId: null, outcome: "applied" as LifecycleOutcome };
      if (isStale(merchant.lastLifecycleEventAt, eventAt)) return { merchantId: merchant.id, outcome: "stale" as LifecycleOutcome };

      const t = now();
      await tx.merchant.update({
        where: { id: merchant.id },
        data: { status: "UNINSTALLED", uninstalledAt: t, lastLifecycleEventAt: eventAt ?? t },
      });
      await tx.oAuthCredential.deleteMany({ where: { merchantId: merchant.id } });
      await tx.dashboardSession.updateMany({ where: { merchantId: merchant.id, revokedAt: null }, data: { revokedAt: t } });
      await tx.dashboardLoginToken.deleteMany({ where: { merchantId: merchant.id } });
      await tx.job.updateMany({
        where: { merchantId: merchant.id, status: { in: ["PENDING", "RUNNING"] } },
        data: { status: "CANCELLED", lastError: "merchant_uninstalled" },
      });
      return { merchantId: merchant.id, outcome: "applied" as LifecycleOutcome };
    },

    /** `app.settings.updated`: keep the latest Salla-side settings snapshot. */
    async storeSallaSettings(tx: Tx, sallaMerchantId: bigint, settings: Record<string, unknown>) {
      const merchant = await ensureMerchant(tx, sallaMerchantId);
      const json = settings as Prisma.InputJsonValue;
      await tx.merchantSettings.upsert({
        where: { merchantId: merchant.id },
        create: { merchantId: merchant.id, sallaSettings: json },
        update: { sallaSettings: json },
      });
      return { merchantId: merchant.id, outcome: "applied" as LifecycleOutcome };
    },
  };
}

export type MerchantLifecycleService = ReturnType<typeof createMerchantLifecycleService>;
