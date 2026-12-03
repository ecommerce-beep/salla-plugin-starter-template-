import { describe, expect, it } from "vitest";
import {
  parseSallaTimestamp,
  resolveExpiry,
  storeAuthorizeDataSchema,
  webhookEnvelopeSchema,
} from "@/modules/salla/salla.schemas";
import { merchantSettingsSchema, updateSettingsSchema } from "@/modules/settings/settings.schema";

describe("webhook envelope validation", () => {
  it("accepts numeric and string merchant ids and converts them to bigint", () => {
    expect(webhookEnvelopeSchema.parse({ event: "app.installed", merchant: 1234509876 }).merchant).toBe(1234509876n);
    expect(webhookEnvelopeSchema.parse({ event: "app.installed", merchant: "1234509876" }).merchant).toBe(1234509876n);
  });

  it("rejects missing/invalid fields", () => {
    expect(webhookEnvelopeSchema.safeParse({ merchant: 1 }).success).toBe(false);
    expect(webhookEnvelopeSchema.safeParse({ event: "x", merchant: "abc" }).success).toBe(false);
    expect(webhookEnvelopeSchema.safeParse({ event: "x", merchant: -5 }).success).toBe(false);
    expect(webhookEnvelopeSchema.safeParse({ event: "<script>", merchant: 1 }).success).toBe(false);
    expect(webhookEnvelopeSchema.safeParse({ event: "e".repeat(101), merchant: 1 }).success).toBe(false);
  });

  it("validates app.store.authorize data", () => {
    const ok = storeAuthorizeDataSchema.safeParse({ access_token: "a".repeat(20), refresh_token: "r".repeat(20), expires: 1634819484, scope: "x offline_access", token_type: "bearer" });
    expect(ok.success).toBe(true);
    expect(storeAuthorizeDataSchema.safeParse({ access_token: "short", expires: 1 }).success).toBe(false);
    expect(storeAuthorizeDataSchema.safeParse({ access_token: "a".repeat(20) }).success).toBe(false);
  });
});

describe("token expiry resolution (docs are ambiguous: timestamp vs lifetime)", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  it("treats large values as unix timestamps", () => {
    expect(resolveExpiry(1634819484, now).toISOString()).toBe(new Date(1634819484 * 1000).toISOString());
  });
  it("treats small values as a lifetime in seconds", () => {
    expect(resolveExpiry(1209599, now).getTime()).toBe(now.getTime() + 1209599 * 1000);
  });
});

describe("Salla timestamps", () => {
  it("parses the documented formats", () => {
    expect(parseSallaTimestamp("2022-12-31 12:31:25")?.toISOString()).toBe("2022-12-31T12:31:25.000Z");
    expect(parseSallaTimestamp("Wed Jun 30 2021 15:24:18 GMT+0300")?.toISOString()).toBe("2021-06-30T12:24:18.000Z");
    expect(parseSallaTimestamp("not a date")).toBeUndefined();
    expect(parseSallaTimestamp(undefined)).toBeUndefined();
  });
});

describe("merchant settings validation", () => {
  const valid = { enabled: true, displayName: "متجري", notificationEmail: "a@b.co", language: "ar" };
  it("accepts valid settings and an empty email", () => {
    expect(merchantSettingsSchema.parse(valid)).toEqual(valid);
    expect(merchantSettingsSchema.safeParse({ ...valid, notificationEmail: "" }).success).toBe(true);
  });
  it("rejects bad values and unknown keys (no merchantId smuggling)", () => {
    expect(merchantSettingsSchema.safeParse({ ...valid, notificationEmail: "nope" }).success).toBe(false);
    expect(merchantSettingsSchema.safeParse({ ...valid, language: "fr" }).success).toBe(false);
    expect(merchantSettingsSchema.safeParse({ ...valid, displayName: "x".repeat(81) }).success).toBe(false);
    expect(merchantSettingsSchema.safeParse({ ...valid, merchantId: "other" }).success).toBe(false);
    expect(updateSettingsSchema.safeParse({ version: 1, values: valid, merchantId: "other" }).success).toBe(false);
  });
});
