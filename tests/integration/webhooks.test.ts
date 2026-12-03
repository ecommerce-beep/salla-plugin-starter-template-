import { afterAll, beforeEach, expect, it } from "vitest";
import { POST as webhookPOST } from "@/app/api/salla/webhooks/route";
import { POST as cronPOST } from "@/app/api/internal/jobs/run/route";
import { WEBHOOK_JOB_TYPE } from "@/modules/webhooks/webhook.service";
import { authorizeEvent, describeDb, installMerchant, loginAs, makeContainer, resetDb, testDb, webhookRequest } from "../helpers/integration";

const ctx = {} as never;
const send = (body: unknown, opts?: Parameters<typeof webhookRequest>[1]) => webhookPOST(webhookRequest(body, opts), ctx);

describeDb("Salla webhooks (end-to-end through the Route Handler)", () => {
  beforeEach(async () => {
    await resetDb();
    makeContainer();
  });
  afterAll(async () => {
    await testDb().$disconnect();
  });

  it("rejects an invalid signature BEFORE any side effect", async () => {
    const res = await send(authorizeEvent(1001), { signature: "0".repeat(64) });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "unauthorized", message: "Invalid webhook signature" } });
    expect(await testDb().webhookEvent.count()).toBe(0);
    expect(await testDb().merchant.count()).toBe(0);
  });

  it("rejects a missing signature and a signature made with the wrong secret", async () => {
    const noSig = new Request("http://localhost:3000/api/salla/webhooks", { method: "POST", body: JSON.stringify(authorizeEvent(1)) });
    expect((await webhookPOST(noSig, ctx)).status).toBe(401);
    expect((await send(authorizeEvent(1), { secret: "another-secret-entirely-123" })).status).toBe(401);
    expect(await testDb().webhookEvent.count()).toBe(0);
  });

  it("returns 400/422 for authenticated but malformed payloads", async () => {
    expect((await send("{not json")).status).toBe(400);
    expect((await send({ event: "app.installed" })).status).toBe(422);
    const bad = authorizeEvent(5);
    (bad.data as Record<string, unknown>).access_token = 123;
    expect((await send(bad)).status).toBe(422);
    expect(await testDb().merchant.count()).toBe(0);
  });

  it("rejects oversized bodies with 413", async () => {
    makeContainer({ env: { WEBHOOK_MAX_BODY_BYTES: "2048" } });
    const res = await send({ event: "order.created", merchant: 1, data: { blob: "x".repeat(5000) } });
    expect(res.status).toBe(413);
  });

  it("app.store.authorize stores the merchant and ENCRYPTED tokens; payload is stored without tokens", async () => {
    const event = authorizeEvent(2001, { access_token: "ory_at_PLAINTEXT_ACCESS_123456", refresh_token: "ory_rt_PLAINTEXT_REFRESH_123456" });
    const res = await send(event);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, status: "PROCESSED", duplicate: false });

    const merchant = await testDb().merchant.findUniqueOrThrow({ where: { sallaMerchantId: 2001n }, include: { credential: true, settings: true } });
    expect(merchant.status).toBe("ACTIVE");
    expect(merchant.settings).not.toBeNull();
    expect(merchant.credential!.scope).toBe("settings.read offline_access");

    // No plaintext token anywhere in the database.
    const dump = JSON.stringify(
      await testDb().$queryRawUnsafe(`SELECT row_to_json(t)::text AS j FROM (SELECT * FROM oauth_credentials) t UNION ALL SELECT row_to_json(w)::text FROM webhook_events w`),
    );
    expect(dump).not.toContain("PLAINTEXT_ACCESS");
    expect(dump).not.toContain("PLAINTEXT_REFRESH");

    // But the service can decrypt it.
    const c = makeContainer();
    expect(await c.credentials.getAccessToken(merchant.id)).toBe("ory_at_PLAINTEXT_ACCESS_123456");
  });

  it("acknowledges duplicate deliveries without processing them twice", async () => {
    const event = authorizeEvent(3001);
    const first = await send(event);
    const second = await send(event);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ duplicate: true });
    const rows = await testDb().webhookEvent.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].duplicateCount).toBe(1);
    expect((await testDb().oAuthCredential.findFirstOrThrow()).version).toBe(1);
  });

  it("handles concurrent duplicate deliveries safely (exactly one event, one job)", async () => {
    await installMerchant(makeContainer(), 4001);
    const event = { event: "order.created", merchant: 4001, created_at: "2026-01-02 10:00:00", data: { id: 777 } };
    const results = await Promise.all(Array.from({ length: 6 }, () => send(event)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await testDb().webhookEvent.count({ where: { eventType: "order.created" } })).toBe(1);
    expect(await testDb().job.count()).toBe(1);
  });

  it("unknown events are recorded as IGNORED (and acknowledged)", async () => {
    const res = await send({ event: "customer.login", merchant: 1, data: {} });
    expect(await res.json()).toMatchObject({ status: "IGNORED" });
  });

  it("queued events create a durable job processed by the worker", async () => {
    const c = makeContainer();
    const merchantId = await installMerchant(c, 5001);
    const res = await send({ event: "order.created", merchant: 5001, data: { id: 42 } });
    expect(await res.json()).toMatchObject({ status: "QUEUED" });
    const job = await testDb().job.findFirstOrThrow();
    expect(job).toMatchObject({ type: WEBHOOK_JOB_TYPE, status: "PENDING", merchantId });

    const stats = await c.jobs.runOnce(c.jobHandlers);
    expect(stats).toEqual({ claimed: 1, succeeded: 1, retried: 0, dead: 0 });
    expect((await testDb().job.findFirstOrThrow()).status).toBe("SUCCEEDED");
    expect((await c.jobs.runOnce(c.jobHandlers)).claimed).toBe(0);
  });

  it("failing jobs are retried with back-off and end up DEAD after maxAttempts", async () => {
    const c = makeContainer();
    await c.db.$transaction((tx) => c.jobs.enqueue(tx, { type: "always.fails", payload: {}, maxAttempts: 2 }));
    const handlers = { "always.fails": async () => Promise.reject(new Error("boom")) };
    expect(await c.jobs.runOnce(handlers)).toMatchObject({ retried: 1 });
    const after1 = await testDb().job.findFirstOrThrow();
    expect(after1.status).toBe("PENDING");
    expect(after1.runAt.getTime()).toBeGreaterThan(Date.now());
    await testDb().job.update({ where: { id: after1.id }, data: { runAt: new Date(0) } });
    expect(await c.jobs.runOnce(handlers)).toMatchObject({ dead: 1 });
    expect(await testDb().job.findFirstOrThrow()).toMatchObject({ status: "DEAD", attempts: 2, lastError: "Error: boom" });
  });

  it("a crashed worker's job is reclaimed after its lock expires, and concurrent workers never double-claim", async () => {
    const c = makeContainer();
    await c.db.$transaction(async (tx) => {
      for (let i = 0; i < 5; i++) await c.jobs.enqueue(tx, { type: "noop", payload: { i } });
    });
    const [a, b] = await Promise.all([c.jobs.claim("w-a", 5), c.jobs.claim("w-b", 5)]);
    const ids = [...a, ...b].map((j) => j.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(5);
    await testDb().job.updateMany({ data: { lockedUntil: new Date(Date.now() - 1000) } });
    expect(await c.jobs.claim("w-c", 10)).toHaveLength(5);
  });

  it("app.uninstalled deletes credentials, revokes sessions and cancels pending jobs", async () => {
    const c = makeContainer();
    const merchantId = await installMerchant(c, 6001);
    const { token } = await loginAs(c, merchantId);
    await send({ event: "order.created", merchant: 6001, data: { id: 1 } });

    const res = await send({ event: "app.uninstalled", merchant: 6001, created_at: "2026-02-01 10:00:00", data: { id: 1, uninstallation_date: "2026-02-01 10:00:00" } });
    expect(res.status).toBe(200);
    const m = await testDb().merchant.findUniqueOrThrow({ where: { id: merchantId } });
    expect(m.status).toBe("UNINSTALLED");
    expect(await testDb().oAuthCredential.count()).toBe(0);
    expect(await c.sessions.resolve(token)).toBeNull();
    expect((await testDb().job.findFirstOrThrow()).status).toBe("CANCELLED");
    await expect(c.credentials.getAccessToken(merchantId)).rejects.toMatchObject({ code: "reauthorization_required" });
  });

  it("re-install after uninstall reactivates the merchant; a late (stale) uninstall retry is ignored", async () => {
    await send({ event: "app.uninstalled", merchant: 7001, created_at: "2026-03-01 09:00:00", data: {} }); // unknown merchant: no-op
    await send(authorizeEvent(7001, { created_at: "2026-03-01 10:00:00" }));
    await send({ event: "app.uninstalled", merchant: 7001, created_at: "2026-03-01 11:00:00", data: {} });
    await send(authorizeEvent(7001, { created_at: "2026-03-01 12:00:00" })); // re-install
    expect((await testDb().merchant.findFirstOrThrow()).status).toBe("ACTIVE");

    // Salla retries an OLD uninstall delivery (different body => not a duplicate) after the re-install:
    const stale = await send({ event: "app.uninstalled", merchant: 7001, created_at: "2026-03-01 11:00:00", data: { retry: true } });
    expect(await stale.json()).toMatchObject({ status: "STALE" });
    expect((await testDb().merchant.findFirstOrThrow()).status).toBe("ACTIVE");
    expect(await testDb().oAuthCredential.count()).toBe(1);
  });

  it("re-authorization (app.updated + app.store.authorize) replaces tokens and clears REAUTH_REQUIRED", async () => {
    const c = makeContainer();
    const merchantId = await installMerchant(c, 8001, { created_at: "2026-04-01 10:00:00" });
    await testDb().oAuthCredential.update({ where: { merchantId }, data: { status: "REAUTH_REQUIRED" } });
    await send({ event: "app.updated", merchant: 8001, data: { app_scopes: ["settings.read"] } });
    await send(authorizeEvent(8001, { access_token: "ory_at_brand_new_token_value", created_at: "2026-04-02 10:00:00" }));
    const cred = await testDb().oAuthCredential.findUniqueOrThrow({ where: { merchantId } });
    expect(cred.status).toBe("ACTIVE");
    expect(cred.version).toBe(2);
    expect(await c.credentials.getAccessToken(merchantId)).toBe("ory_at_brand_new_token_value");
  });

  it("app.settings.updated stores Salla-side settings", async () => {
    await send({ event: "app.settings.updated", merchant: 9001, data: { settings: { box_size: ["small"], ads_activated: true } } });
    const s = await testDb().merchantSettings.findFirstOrThrow();
    expect(s.sallaSettings).toEqual({ box_size: ["small"], ads_activated: true });
  });

  it("cron job endpoint is hidden without CRON_SECRET and requires the bearer secret", async () => {
    const req = (auth?: string) => new Request("http://localhost:3000/api/internal/jobs/run", { method: "POST", headers: auth ? { authorization: auth } : {} });
    expect((await cronPOST(req("Bearer x"), ctx)).status).toBe(404);
    makeContainer({ env: { CRON_SECRET: "cron-secret-value-123" } });
    expect((await cronPOST(req(), ctx)).status).toBe(401);
    expect((await cronPOST(req("Bearer wrong"), ctx)).status).toBe(401);
    const ok = await cronPOST(req("Bearer cron-secret-value-123"), ctx);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ data: { claimed: 0, succeeded: 0, retried: 0, dead: 0 } });
  });
});
