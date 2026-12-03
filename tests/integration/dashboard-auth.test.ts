import { afterAll, beforeEach, expect, it } from "vitest";
import { GET as statusGET } from "@/app/api/dashboard/status/route";
import { GET as settingsGET, PUT as settingsPUT } from "@/app/api/dashboard/settings/route";
import { GET as storeInfoGET } from "@/app/api/dashboard/store-info/route";
import { GET as devLoginGET } from "@/app/api/auth/dev-login/route";
import { POST as logoutPOST } from "@/app/api/auth/logout/route";
import { POST as embeddedPOST } from "@/app/api/auth/salla/embedded/route";
import { dashboardRequest, describeDb, fetchMock, installMerchant, loginAs, makeContainer, resetDb, testDb } from "../helpers/integration";

const ctx = {} as never;
const ORIGIN = "http://localhost:3000";
const validSettings = { enabled: false, displayName: "Store A", notificationEmail: "a@example.com", language: "en" };

describeDb("dashboard authentication, CSRF and merchant isolation", () => {
  beforeEach(async () => {
    await resetDb();
    makeContainer();
  });
  afterAll(async () => {
    await testDb().$disconnect();
  });

  it("every dashboard API rejects requests without a session (401)", async () => {
    for (const [handler, path] of [
      [statusGET, "/api/dashboard/status"],
      [settingsGET, "/api/dashboard/settings"],
      [storeInfoGET, "/api/dashboard/store-info"],
    ] as const) {
      const res = await handler(dashboardRequest(path), ctx);
      expect(res.status).toBe(401);
    }
    const put = await settingsPUT(dashboardRequest("/api/dashboard/settings", { method: "PUT", origin: ORIGIN, body: { version: 1, values: validSettings } }), ctx);
    expect(put.status).toBe(401);
  });

  it("forged or random session cookies are rejected", async () => {
    await installMerchant(makeContainer(), 111);
    const res = await statusGET(dashboardRequest("/api/dashboard/status", { cookie: "salla_app_session=forged-value-1234567890" }), ctx);
    expect(res.status).toBe(401);
  });

  it("a merchant id in the query string grants nothing (no trust in unverified ids)", async () => {
    await installMerchant(makeContainer(), 222);
    const res = await statusGET(new Request(`${ORIGIN}/api/dashboard/status?merchant=222`), ctx);
    expect(res.status).toBe(401);
  });

  it("returns a safe status DTO (no token material) for the session's merchant", async () => {
    const c = makeContainer();
    const merchantId = await installMerchant(c, 333, { access_token: "ory_at_should_never_leak_123" });
    const { cookie } = await loginAs(c, merchantId);
    const res = await statusGET(dashboardRequest("/api/dashboard/status", { cookie }), ctx);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("ory_at_");
    expect(text).not.toContain("Encrypted");
    expect(JSON.parse(text).data).toMatchObject({ merchant: { sallaMerchantId: "333", status: "ACTIVE" }, connection: { state: "connected", canRefresh: true } });
  });

  it("merchant A can never read or modify merchant B's settings", async () => {
    const c = makeContainer();
    const a = await installMerchant(c, 1000);
    const b = await installMerchant(c, 2000);
    await c.settings.update(b, 1, { enabled: true, displayName: "Store B", notificationEmail: "", language: "ar" });
    const sa = await loginAs(c, a);

    const getA = await settingsGET(dashboardRequest("/api/dashboard/settings", { cookie: sa.cookie }), ctx);
    expect((await getA.json()).data.values.displayName).toBe("");

    const put = await settingsPUT(dashboardRequest("/api/dashboard/settings", { method: "PUT", cookie: sa.cookie, csrf: sa.csrf, origin: ORIGIN, body: { version: 1, values: validSettings } }), ctx);
    expect(put.status).toBe(200);

    // Trying to target B by smuggling ids is rejected by the strict schema.
    const smuggle = await settingsPUT(
      dashboardRequest("/api/dashboard/settings", { method: "PUT", cookie: sa.cookie, csrf: sa.csrf, origin: ORIGIN, body: { version: 2, merchantId: b, values: { ...validSettings, displayName: "pwned" } } }),
      ctx,
    );
    expect(smuggle.status).toBe(422);

    expect((await c.settings.get(b)).values.displayName).toBe("Store B");
    expect((await c.settings.get(a)).values.displayName).toBe("Store A");
  });

  it("state-changing requests require same-origin AND a valid session-bound CSRF token", async () => {
    const c = makeContainer();
    const a = await installMerchant(c, 3000);
    const b = await installMerchant(c, 4000);
    const sa = await loginAs(c, a);
    const sb = await loginAs(c, b);
    const put = (opts: { csrf?: string; origin?: string }) =>
      settingsPUT(dashboardRequest("/api/dashboard/settings", { method: "PUT", cookie: sa.cookie, body: { version: 1, values: validSettings }, ...opts }), ctx);

    expect((await put({ origin: ORIGIN })).status).toBe(403); // no token
    expect((await put({ csrf: sa.csrf })).status).toBe(403); // no origin
    expect((await put({ csrf: sa.csrf, origin: "https://evil.example" })).status).toBe(403);
    expect((await put({ csrf: sb.csrf, origin: ORIGIN })).status).toBe(403); // another session's token
    expect((await put({ csrf: sa.csrf, origin: ORIGIN })).status).toBe(200);
  });

  it("rejects stale writes with 409 (optimistic concurrency) and invalid input with 422", async () => {
    const c = makeContainer();
    const a = await installMerchant(c, 5000);
    const s = await loginAs(c, a);
    const put = (body: unknown) => settingsPUT(dashboardRequest("/api/dashboard/settings", { method: "PUT", cookie: s.cookie, csrf: s.csrf, origin: ORIGIN, body }), ctx);
    expect((await put({ version: 1, values: validSettings })).status).toBe(200);
    expect((await put({ version: 1, values: validSettings })).status).toBe(409);
    expect((await put({ version: 2, values: { ...validSettings, notificationEmail: "bad" } })).status).toBe(422);
  });

  it("dev login link is single-use, creates an HTTP-only session cookie, and is disabled when the flag is off", async () => {
    const c = makeContainer();
    await installMerchant(c, 6000);
    const { token } = await c.sessions.createLoginToken(6000n);
    const res = await devLoginGET(new Request(`${ORIGIN}/api/auth/dev-login?token=${token}`), ctx);
    expect(res.status).toBe(303);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const sessionCookie = cookie.split(";")[0];
    expect((await statusGET(dashboardRequest("/api/dashboard/status", { cookie: sessionCookie }), ctx)).status).toBe(200);

    expect((await devLoginGET(new Request(`${ORIGIN}/api/auth/dev-login?token=${token}`), ctx)).status).toBe(401); // reused
    expect((await devLoginGET(new Request(`${ORIGIN}/api/auth/dev-login?token=nope`), ctx)).status).toBe(401);

    makeContainer({ env: { DASHBOARD_DEV_LOGIN: "false" } });
    const { token: t2 } = await c.sessions.createLoginToken(6000n);
    expect((await devLoginGET(new Request(`${ORIGIN}/api/auth/dev-login?token=${t2}`), ctx)).status).toBe(404);
  });

  it("expired login links and expired sessions are rejected", async () => {
    const c = makeContainer();
    const m = await installMerchant(c, 6500);
    const { token } = await c.sessions.createLoginToken(6500n);
    await testDb().dashboardLoginToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
    expect((await devLoginGET(new Request(`${ORIGIN}/api/auth/dev-login?token=${token}`), ctx)).status).toBe(401);
    const s = await loginAs(c, m);
    await testDb().dashboardSession.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
    expect((await statusGET(dashboardRequest("/api/dashboard/status", { cookie: s.cookie }), ctx)).status).toBe(401);
  });

  it("logout revokes the session server-side", async () => {
    const c = makeContainer();
    const m = await installMerchant(c, 7000);
    const s = await loginAs(c, m);
    const res = await logoutPOST(dashboardRequest("/api/auth/logout", { method: "POST", cookie: s.cookie, csrf: s.csrf, origin: ORIGIN }), ctx);
    expect(res.status).toBe(200);
    expect((await statusGET(dashboardRequest("/api/dashboard/status", { cookie: s.cookie }), ctx)).status).toBe(401);
  });

  it("Salla embedded sign-in fails closed (501) until implemented", async () => {
    const res = await embeddedPOST(new Request(`${ORIGIN}/api/auth/salla/embedded`, { method: "POST", headers: { authorization: "Bearer anything" } }), ctx);
    expect(res.status).toBe(501);
  });

  it("store-info example calls the (mocked) Salla API with the merchant's token and maps rate limits", async () => {
    const mock = fetchMock((url, init) => {
      const auth = (init.headers as Record<string, string>).Authorization;
      if (url.pathname.endsWith("/store/info") && auth === "Bearer ory_at_store_info_token_1") {
        return Response.json({ status: 200, success: true, data: { id: 1, name: "متجر تجريبي", domain: "demo.salla.sa", currency: "SAR", email: "private@x.y" } });
      }
      return Response.json({ error: { message: "unexpected" } }, { status: 500 });
    });
    const c = makeContainer({ fetch: mock.fetch });
    const m = await installMerchant(c, 8000, { access_token: "ory_at_store_info_token_1" });
    const s = await loginAs(c, m);
    const res = await storeInfoGET(dashboardRequest("/api/dashboard/store-info", { cookie: s.cookie }), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({ id: 1, name: "متجر تجريبي", domain: "demo.salla.sa", plan: null, currency: "SAR" });
    expect(JSON.stringify(body)).not.toContain("private@x.y"); // only whitelisted fields

    const limited = fetchMock(() => Response.json({ error: { message: "Too Many Attempts" } }, { status: 429, headers: { "retry-after": "30" } }));
    makeContainer({ fetch: limited.fetch });
    const res429 = await storeInfoGET(dashboardRequest("/api/dashboard/store-info", { cookie: s.cookie }), ctx);
    expect(res429.status).toBe(429);
    expect(res429.headers.get("retry-after")).toBe("30");
    expect(limited.calls.length).toBe(4); // 1 + 3 retries
  });

  it("sessions of an uninstalled merchant stop working", async () => {
    const c = makeContainer();
    const m = await installMerchant(c, 9000);
    const s = await loginAs(c, m);
    await testDb().merchant.update({ where: { id: m }, data: { status: "UNINSTALLED" } });
    expect((await statusGET(dashboardRequest("/api/dashboard/status", { cookie: s.cookie }), ctx)).status).toBe(401);
  });
});
