import { z } from "zod";

/**
 * Example merchant settings. Replace these fields with your app's own.
 * `.strict()` rejects unknown keys, so clients can't smuggle in fields like `merchantId`.
 */
export const merchantSettingsSchema = z
  .object({
    enabled: z.boolean(),
    displayName: z.string().trim().max(80),
    notificationEmail: z.union([z.email().max(254), z.literal("")]),
    language: z.enum(["ar", "en"]),
  })
  .strict();

export type MerchantSettingsValues = z.infer<typeof merchantSettingsSchema>;

export const defaultMerchantSettings: MerchantSettingsValues = {
  enabled: true,
  displayName: "",
  notificationEmail: "",
  language: "ar",
};

export const updateSettingsSchema = z
  .object({
    /** Optimistic concurrency: the version the client last read. */
    version: z.number().int().positive(),
    values: merchantSettingsSchema,
  })
  .strict();
