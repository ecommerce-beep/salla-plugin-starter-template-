import { afterAll, beforeEach, expect, it } from "vitest";
import { describeDb, installMerchant, makeContainer, resetDb, testDb } from "../helpers/integration";

describeDb("database model behaviour", () => {
  beforeEach(async () => {
    await resetDb();
  });
  afterAll(async () => {
    await testDb().$disconnect();
  });

  it("enforces one merchant per Salla store id", async () => {
    await testDb().merchant.create({ data: { sallaMerchantId: 1n } });
    await expect(testDb().merchant.create({ data: { sallaMerchantId: 1n } })).rejects.toMatchObject({ code: "P2002" });
  });

  it("enforces one credential and one settings row per merchant", async () => {
    const m = await testDb().merchant.create({ data: { sallaMerchantId: 2n } });
    const cred = { merchantId: m.id, accessTokenEncrypted: "v1.k1.a.b.c", encryptionKeyId: "k1", accessTokenExpiresAt: new Date() };
    await testDb().oAuthCredential.create({ data: cred });
    await expect(testDb().oAuthCredential.create({ data: cred })).rejects.toMatchObject({ code: "P2002" });
    await testDb().merchantSettings.create({ data: { merchantId: m.id } });
    await expect(testDb().merchantSettings.create({ data: { merchantId: m.id } })).rejects.toMatchObject({ code: "P2002" });
  });

  it("webhook delivery keys are unique (idempotency at the database level)", async () => {
    const e = { deliveryKey: "abc", eventType: "x", sallaMerchantId: 1n, status: "IGNORED" as const, payload: {} };
    await testDb().webhookEvent.create({ data: e });
    await expect(testDb().webhookEvent.create({ data: e })).rejects.toMatchObject({ code: "P2002" });
  });

  it("deleting a merchant cascades to its private data but keeps the webhook audit trail", async () => {
    const c = makeContainer();
    const id = await installMerchant(c, 3);
    await c.db.$transaction((tx) => c.sessions.createSession(tx, id, "test"));
    await testDb().merchant.delete({ where: { id } });
    expect(await testDb().oAuthCredential.count()).toBe(0);
    expect(await testDb().merchantSettings.count()).toBe(0);
    expect(await testDb().dashboardSession.count()).toBe(0);
    const events = await testDb().webhookEvent.findMany();
    expect(events).toHaveLength(1);
    expect(events[0].merchantId).toBeNull();
  });

  it("stores Salla ids larger than 2^31 exactly (BigInt)", async () => {
    const big = 9_007_199_254_740_993n;
    await testDb().merchant.create({ data: { sallaMerchantId: big } });
    expect((await testDb().merchant.findFirstOrThrow()).sallaMerchantId).toBe(big);
  });

  it("settings default to safe values and stale JSON is normalised", async () => {
    const c = makeContainer();
    const id = await installMerchant(c, 4);
    await testDb().merchantSettings.update({ where: { merchantId: id }, data: { values: { enabled: false, removedField: 1 } } });
    expect((await c.settings.get(id)).values).toEqual({ enabled: false, displayName: "", notificationEmail: "", language: "ar" });
  });
});
