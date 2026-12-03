import { describe } from "vitest";
import { buildConfig } from "@/shared/config/env";
import { createLogger } from "@/shared/logging/logger";
import { createContainer, setContainerForTests, type Container, type ContainerOverrides } from "@/server/container";
import { createPrismaClient, type Db } from "@/server/db/client";
import { computeSallaSignature } from "@/modules/salla/webhook-signature";
import { getTestDatabaseUrl } from "./test-db-url";

export const hasTestDb = !!getTestDatabaseUrl();
/** Integration suites are skipped (with a warning from global setup) when no test DB is configured. */
export const describeDb = hasTestDb ? describe : describe.skip;

let sharedDb: Db | undefined;
export function testDb(): Db {
  sharedDb ??= createPrismaClient(process.env.DATABASE_URL!);
  return sharedDb;
}

export async function resetDb(db: Db = testDb()) {
  await db.$executeRawUnsafe(
    `TRUNCATE "jobs", "webhook_events", "dashboard_login_tokens", "dashboard_sessions", "merchant_settings", "oauth_credentials", "merchants" RESTART IDENTITY CASCADE`,
  );
}

export const silentLogger = createLogger({ level: "error", sink: () => undefined });

export function makeContainer(overrides: ContainerOverrides & { env?: Record<string, string> } = {}): Container {
  const config = buildConfig({ ...process.env, ...(overrides.env ?? {}) });
  const c = createContainer({ db: testDb(), logger: silentLogger, config, sleep: async () => undefined, ...overrides });
  setContainerForTests(c);
  return c;
}

export const WEBHOOK_SECRET = () => process.env.SALLA_WEBHOOK_SECRET!;

export function webhookRequest(body: unknown, opts: { secret?: string; signature?: string; headers?: Record<string, string> } = {}): Request {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const signature = opts.signature ?? computeSallaSignature(opts.secret ?? WEBHOOK_SECRET(), raw);
  return new Request("http://localhost:3000/api/salla/webhooks", {
    method: "POST",
    headers: { "content-type": "application/json", "x-salla-signature": signature, "x-salla-security-strategy": "Signature", ...opts.headers },
    body: raw,
  });
}

let counter = 0;
export function authorizeEvent(merchant: number, overrides: Partial<{ access_token: string; refresh_token: string; expires: number; created_at: string }> = {}) {
  counter++;
  return {
    event: "app.store.authorize",
    merchant,
    created_at: overrides.created_at ?? "2026-01-01 10:00:00",
    data: {
      access_token: overrides.access_token ?? `ory_at_access_${merchant}_${counter}_xxxxxxxxxxxxxxxx`,
      refresh_token: overrides.refresh_token ?? `ory_rt_refresh_${merchant}_${counter}_xxxxxxxxxxxxxxx`,
      expires: overrides.expires ?? 1209599,
      scope: "settings.read offline_access",
      token_type: "bearer",
    },
  };
}

/** Installs a merchant through the real webhook path and returns its internal id. */
export async function installMerchant(c: Container, sallaMerchantId: number, overrides: Parameters<typeof authorizeEvent>[1] = {}) {
  const raw = JSON.stringify(authorizeEvent(sallaMerchantId, overrides));
  await c.webhooks.receive(Buffer.from(raw), new Headers({ "x-salla-signature": computeSallaSignature(WEBHOOK_SECRET(), raw) }));
  const m = await c.db.merchant.findUniqueOrThrow({ where: { sallaMerchantId: BigInt(sallaMerchantId) } });
  return m.id;
}

/** Creates a real dashboard session for a merchant and returns the Cookie header + CSRF token. */
export async function loginAs(c: Container, merchantId: string) {
  const session = await c.db.$transaction((tx) => c.sessions.createSession(tx, merchantId, "test"));
  return {
    cookie: `salla_app_session=${session.token}`,
    csrf: c.sessions.csrfTokenFor(session.sessionId),
    token: session.token,
  };
}

export function dashboardRequest(path: string, init: { method?: string; cookie?: string; csrf?: string; origin?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (init.cookie) headers.cookie = init.cookie;
  if (init.csrf) headers["x-csrf-token"] = init.csrf;
  if (init.origin !== undefined) headers.origin = init.origin;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`http://localhost:3000${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

/** Builds a fetch mock from a routing function. */
export function fetchMock(route: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push({ url, init });
    return route(url, init);
  }) as typeof fetch;
  return { fetch: fn, calls };
}
