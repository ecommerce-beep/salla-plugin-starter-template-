import { describe, expect, it, vi } from "vitest";
import { createSallaApiClient, SallaApiError, type TokenProvider } from "@/modules/salla/api-client";
import { createOAuthClient, SallaOAuthError } from "@/modules/salla/oauth-client";
import { createLogger } from "@/shared/logging/logger";

const logger = createLogger({ sink: () => undefined });
const BASE = "https://api.salla.test/admin/v2";

function setup(responses: (Response | Error)[], tokens?: Partial<TokenProvider>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    const next = responses.shift();
    if (!next) throw new Error("unexpected call");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  const sleep = vi.fn(async () => undefined);
  const provider: TokenProvider = {
    getAccessToken: vi.fn(async () => "token-1"),
    forceRefresh: vi.fn(async () => "token-2"),
    ...tokens,
  };
  const client = createSallaApiClient({ baseUrl: BASE, tokens: provider, timeoutMs: 1000, logger, fetch: fetchFn, sleep, maxRetries: 2 });
  return { client, calls, sleep, provider };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("Salla API client", () => {
  it("sends the merchant's bearer token and parses JSON", async () => {
    const { client, calls, provider } = setup([json(200, { data: { name: "Store" } })]);
    const res = await client.request<{ data: { name: string } }>("m1", { path: "/store/info", query: { a: 1 } });
    expect(res.data.name).toBe("Store");
    expect(provider.getAccessToken).toHaveBeenCalledWith("m1");
    expect(calls[0].url).toBe(`${BASE}/store/info?a=1`);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer token-1");
  });

  it("honours Retry-After on 429 and then succeeds", async () => {
    const { client, sleep } = setup([json(429, {}, { "retry-after": "2" }), json(200, { ok: true })]);
    await expect(client.request("m1", { path: "/orders" })).resolves.toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("gives up after max retries on persistent 429 with a typed rate-limit error", async () => {
    const { client } = setup([json(429, {}), json(429, {}), json(429, { error: { code: "rate", message: "slow down" } }, { "retry-after": "7" })]);
    const err = await client.request("m1", { path: "/orders" }).then(
      () => expect.fail("request should fail"),
      (e: SallaApiError) => e,
    );
    expect(err).toBeInstanceOf(SallaApiError);
    expect(err.isRateLimited).toBe(true);
    expect(err.retryAfterSeconds).toBe(7);
  });

  it("retries 5xx for GET but NOT for POST (avoid duplicate writes)", async () => {
    const get = setup([json(503, {}), json(200, { ok: 1 })]);
    await expect(get.client.request("m1", { path: "/x" })).resolves.toEqual({ ok: 1 });
    const post = setup([json(503, {}), json(200, { ok: 1 })]);
    await expect(post.client.request("m1", { method: "POST", path: "/x", body: {} })).rejects.toMatchObject({ status: 503 });
    expect(post.calls).toHaveLength(1);
  });

  it("retries network errors for GET only", async () => {
    const get = setup([new TypeError("fetch failed"), json(200, { ok: 1 })]);
    await expect(get.client.request("m1", { path: "/x" })).resolves.toEqual({ ok: 1 });
    const del = setup([new TypeError("fetch failed")]);
    await expect(del.client.request("m1", { method: "DELETE", path: "/x" })).rejects.toMatchObject({ code: "network_error" });
  });

  it("on 401 forces exactly one refresh with the rejected token, then retries", async () => {
    const { client, provider, calls } = setup([json(401, {}), json(200, { ok: 1 })]);
    await expect(client.request("m1", { path: "/x" })).resolves.toEqual({ ok: 1 });
    expect(provider.forceRefresh).toHaveBeenCalledWith("m1", "token-1");
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe("Bearer token-2");
    const twice = setup([json(401, {}), json(401, { error: { message: "Unauthorized" } })]);
    await expect(twice.client.request("m1", { path: "/x" })).rejects.toMatchObject({ status: 401 });
    expect(twice.provider.forceRefresh).toHaveBeenCalledTimes(1);
  });

  it("parses Salla error bodies (code, message, fields) without leaking the token", async () => {
    const { client } = setup([json(422, { status: 422, success: false, error: { code: "error", message: "alert.invalid_fields", fields: { name: ["required"] } } })]);
    const err = await client.request("m1", { method: "POST", path: "/products", body: {} }).catch((e) => e);
    expect(err).toMatchObject({ status: 422, code: "error", message: "alert.invalid_fields", fields: { name: ["required"] } });
    expect(JSON.stringify(err)).not.toContain("token-1");
  });

  it("paginates through all pages", async () => {
    const page = (n: number, total: number) => json(200, { data: [{ id: n * 10 + 1 }, { id: n * 10 + 2 }], pagination: { currentPage: n, totalPages: total } });
    const { client, calls } = setup([page(1, 3), page(2, 3), page(3, 3)]);
    const ids: number[] = [];
    for await (const item of client.paginate<{ id: number }>("m1", "/orders", { per_page: 2 })) ids.push(item.id);
    expect(ids).toEqual([11, 12, 21, 22, 31, 32]);
    expect(calls.map((c) => new URL(c.url).searchParams.get("page"))).toEqual(["1", "2", "3"]);
  });

  it("refuses to send the token to a non-Salla origin", async () => {
    const { client } = setup([]);
    await expect(client.request("m1", { path: "https://evil.example/steal" })).rejects.toThrow(/non-Salla/);
  });
});

describe("Salla OAuth refresh client", () => {
  const make = (res: Response | Error) => {
    const fetchFn = vi.fn(async () => {
      if (res instanceof Error) throw res;
      return res;
    }) as unknown as typeof fetch;
    const client = createOAuthClient({ accountsBaseUrl: "https://accounts.salla.test", clientId: "cid", clientSecret: "cs", timeoutMs: 1000, fetch: fetchFn, now: () => new Date("2026-01-01T00:00:00Z") });
    return { client, fetchFn };
  };

  it("posts a form-encoded refresh_token grant and maps expires_in", async () => {
    const { client, fetchFn } = make(json(200, { access_token: "ory_at_new_token_value", refresh_token: "ory_rt_new_refresh", expires_in: 1209599, scope: "a b", token_type: "bearer" }));
    const t = await client.refresh("ory_rt_old_refresh_tok");
    expect(t.accessToken).toBe("ory_at_new_token_value");
    expect(t.refreshToken).toBe("ory_rt_new_refresh");
    expect(t.expiresAt.toISOString()).toBe(new Date(Date.parse("2026-01-01T00:00:00Z") + 1209599000).toISOString());
    const [url, init] = (fetchFn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe("https://accounts.salla.test/oauth2/token");
    const body = new URLSearchParams(String(init.body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("ory_rt_old_refresh_tok");
    expect(body.get("client_id")).toBe("cid");
  });

  it("classifies failures", async () => {
    await expect(make(json(400, { error: "invalid_grant" })).client.refresh("x".repeat(20))).rejects.toMatchObject({ kind: "invalid_grant" });
    await expect(make(json(401, { error: "invalid_client" })).client.refresh("x".repeat(20))).rejects.toMatchObject({ kind: "invalid_client" });
    await expect(make(json(502, {})).client.refresh("x".repeat(20))).rejects.toMatchObject({ kind: "transient" });
    await expect(make(new TypeError("down")).client.refresh("x".repeat(20))).rejects.toBeInstanceOf(SallaOAuthError);
    await expect(make(json(200, { nope: true })).client.refresh("x".repeat(20))).rejects.toMatchObject({ kind: "transient" });
  });
});
