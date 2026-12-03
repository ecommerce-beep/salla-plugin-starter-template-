import type { Db } from "@/server/db/client";
import { AppError } from "@/shared/errors/app-error";
import { defaultMerchantSettings, merchantSettingsSchema, type MerchantSettingsValues } from "./settings.schema";

/**
 * Merchant settings data access. Every method takes the merchantId from the
 * *verified session* (never from the request body or URL), and every query
 * filters by it. That is the merchant-isolation boundary.
 */

export interface SettingsDto {
  version: number;
  values: MerchantSettingsValues;
  updatedAt: string | null;
}

function normalise(raw: unknown): MerchantSettingsValues {
  // Stored JSON may be older than the current schema: merge defaults, drop unknown keys.
  const merged = { ...defaultMerchantSettings, ...(raw && typeof raw === "object" ? raw : {}) };
  const parsed = merchantSettingsSchema.safeParse(Object.fromEntries(Object.keys(defaultMerchantSettings).map((k) => [k, (merged as Record<string, unknown>)[k]])));
  return parsed.success ? parsed.data : defaultMerchantSettings;
}

export function createSettingsService(deps: { db: Db }) {
  const { db } = deps;

  return {
    async get(merchantId: string): Promise<SettingsDto> {
      const row = await db.merchantSettings.findUnique({ where: { merchantId } });
      if (!row) return { version: 1, values: defaultMerchantSettings, updatedAt: null };
      return { version: row.version, values: normalise(row.values), updatedAt: row.updatedAt.toISOString() };
    },

    async update(merchantId: string, expectedVersion: number, values: MerchantSettingsValues): Promise<SettingsDto> {
      const valid = merchantSettingsSchema.parse(values);
      return db.$transaction(async (tx) => {
        await tx.merchantSettings.upsert({ where: { merchantId }, create: { merchantId }, update: {} });
        const res = await tx.merchantSettings.updateMany({
          where: { merchantId, version: expectedVersion },
          data: { values: valid, version: { increment: 1 } },
        });
        if (res.count !== 1) throw new AppError("conflict", "Settings were changed elsewhere. Reload and try again.");
        const row = await tx.merchantSettings.findUniqueOrThrow({ where: { merchantId } });
        return { version: row.version, values: normalise(row.values), updatedAt: row.updatedAt.toISOString() };
      });
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
