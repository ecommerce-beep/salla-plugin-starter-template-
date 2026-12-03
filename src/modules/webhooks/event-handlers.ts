import { AppError } from "@/shared/errors/app-error";
import type { MerchantLifecycleService } from "@/modules/merchants/merchant-lifecycle.service";
import { appInstalledDataSchema, appSettingsUpdatedDataSchema, resolveExpiry, storeAuthorizeDataSchema } from "@/modules/salla/salla.schemas";
import type { WebhookRegistry } from "./webhook.service";

/**
 * >>> This is where a new app adds its webhook logic. <<<
 *
 * `sync`   : runs inside the receiving DB transaction. Keep it DB-only and fast.
 *            Used for app lifecycle events that must be applied before we acknowledge.
 * `queued` : runs later in the job worker (at-least-once, must be idempotent). Use this
 *            for anything slow or that calls the Salla API (e.g. order.created).
 *
 * Remember to subscribe to the same events in the Salla Partners Portal, and to request
 * only the scopes your handlers actually need.
 */
export function buildWebhookRegistry(deps: { lifecycle: MerchantLifecycleService; now?: () => Date }): WebhookRegistry {
  const { lifecycle } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    sync: {
      "app.store.authorize": async (tx, envelope, { eventAt }) => {
        const parsed = storeAuthorizeDataSchema.safeParse(envelope.data);
        if (!parsed.success) throw new AppError("validation_failed", "Invalid app.store.authorize payload");
        const d = parsed.data;
        return lifecycle.authorize(
          tx,
          envelope.merchant,
          {
            accessToken: d.access_token,
            refreshToken: d.refresh_token ?? null,
            expiresAt: resolveExpiry(d.expires, now()),
            scope: d.scope,
            tokenType: d.token_type,
          },
          eventAt,
        );
      },

      "app.installed": async (tx, envelope) => {
        const d = appInstalledDataSchema.safeParse(envelope.data ?? {});
        return lifecycle.recordInstallMetadata(tx, envelope.merchant, {
          appScopes: d.success ? d.data.app_scopes : undefined,
          storeType: d.success ? d.data.store_type : undefined,
        });
      },

      // Salla sends app.updated and then a fresh app.store.authorize with new tokens.
      "app.updated": async (tx, envelope) => {
        const d = appInstalledDataSchema.safeParse(envelope.data ?? {});
        return lifecycle.recordInstallMetadata(tx, envelope.merchant, {
          appScopes: d.success ? d.data.app_scopes : undefined,
          storeType: d.success ? d.data.store_type : undefined,
        });
      },

      "app.uninstalled": async (tx, envelope, { eventAt }) => lifecycle.uninstall(tx, envelope.merchant, eventAt),

      "app.settings.updated": async (tx, envelope) => {
        const d = appSettingsUpdatedDataSchema.safeParse(envelope.data ?? {});
        if (!d.success) throw new AppError("validation_failed", "Invalid app.settings.updated payload");
        return lifecycle.storeSallaSettings(tx, envelope.merchant, d.data.settings);
      },
    },

    queued: {
      // Example business handler. Replace with your app's logic.
      "order.created": async (event, { logger }) => {
        const data = (event.payload as { data?: { id?: unknown } }).data;
        logger.info("order.created received (example handler)", { merchantId: event.merchantId, orderId: data?.id });
      },
    },
  };
}
