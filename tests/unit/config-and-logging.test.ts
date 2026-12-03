import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildConfig, ConfigError } from "@/shared/config/env";
import { createLogger, REDACTED, redact, stripSecrets } from "@/shared/logging/logger";
import { errorResponse } from "@/shared/http/responses";
import { AppError } from "@/shared/errors/app-error";
import { readRawBody } from "@/shared/http/body";

const base = {
  NODE_ENV: "development",
  SESSION_SECRET: "x".repeat(40),
  TOKEN_ENCRYPTION_KEYS: `k1:${randomBytes(32).toString("base64")}`,
};

describe("configuration", () => {
  it("builds without any secrets (so build/unit tests need no credentials)", () => {
    expect(() => buildConfig({})).not.toThrow();
  });

  it("fails per feature with the variable NAME only", () => {
    const cfg = buildConfig({ SALLA_CLIENT_SECRET: "super-secret-value" });
    try {
      void cfg.salla;
      expect.fail("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as ConfigError).missing).toEqual(["SALLA_CLIENT_ID"]);
      expect((e as Error).message).not.toContain("super-secret-value");
    }
    expect(() => cfg.databaseUrl).toThrow(/DATABASE_URL/);
  });

  it("refuses dev login and plain-http APP_URL in production", () => {
    const prod = buildConfig({ ...base, NODE_ENV: "production", DASHBOARD_DEV_LOGIN: "true", APP_URL: "http://example.com" });
    expect(() => prod.session).toThrow(/DASHBOARD_DEV_LOGIN/);
    expect(() => prod.appUrl).toThrow(/https/);
  });

  it("disables dev login unless explicitly enabled, and uses Secure cookies for SameSite=None", () => {
    expect(buildConfig(base).session.devLoginEnabled).toBe(false);
    expect(buildConfig({ ...base, SESSION_COOKIE_SAMESITE: "none" }).session.secureCookie).toBe(true);
  });

  it("rejects short secrets", () => {
    expect(() => buildConfig({ ...base, SESSION_SECRET: "short" }).session).toThrow(/32/);
    expect(() => buildConfig({ SALLA_WEBHOOK_SECRET: "short" }).webhook).toThrow(/short/);
  });
});

describe("log redaction", () => {
  it("redacts sensitive keys recursively and token-looking strings", () => {
    const out = redact({
      access_token: "abc",
      nested: { refreshToken: "def", headers: { Authorization: "Bearer x" }, ok: 1 },
      msg: "got ory_at_abcdefghijklmnop.qrs and Bearer abcdefghijklmnopqrstuvwxyz",
    }) as Record<string, unknown>;
    expect(out.access_token).toBe(REDACTED);
    expect((out.nested as Record<string, unknown>).refreshToken).toBe(REDACTED);
    expect((out.nested as Record<string, Record<string, unknown>>).headers.Authorization).toBe(REDACTED);
    expect((out.nested as Record<string, unknown>).ok).toBe(1);
    expect(out.msg).not.toContain("ory_at_");
    expect(out.msg).not.toContain("abcdefghijklmnopqrstuvwxyz");
  });

  it("stripSecrets does not truncate large payloads", () => {
    const items = Array.from({ length: 120 }, (_, i) => ({ i }));
    expect((stripSecrets({ items }) as { items: unknown[] }).items).toHaveLength(120);
  });

  it("logger output never contains secrets", () => {
    const lines: string[] = [];
    const log = createLogger({ level: "debug", sink: (_l, line) => lines.push(line) });
    log.info("refreshed", { token: "tok_123", client_secret: "cs", merchantId: "m1" });
    expect(lines[0]).not.toContain("tok_123");
    expect(lines[0]).not.toContain('"cs"');
    expect(JSON.parse(lines[0]).merchantId).toBe("m1");
  });
});

describe("safe error responses", () => {
  const silent = createLogger({ sink: () => undefined });
  it("hides internal error details", async () => {
    const res = errorResponse(new Error("password=hunter2 at db"), silent);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("hunter2");
  });
  it("maps AppError and ConfigError", async () => {
    expect(errorResponse(new AppError("unauthorized", "Authentication required"), silent).status).toBe(401);
    const cfg = errorResponse(new ConfigError("Missing SALLA_CLIENT_ID", ["SALLA_CLIENT_ID"]), silent);
    expect(cfg.status).toBe(503);
    expect(JSON.stringify(await cfg.json())).not.toContain("SALLA_CLIENT_ID");
  });
});

describe("request body size limit", () => {
  it("rejects by Content-Length and by streamed size", async () => {
    const big = new Request("http://x", { method: "POST", body: "a".repeat(2048), headers: { "content-length": "2048" } });
    await expect(readRawBody(big, 1024)).rejects.toMatchObject({ code: "payload_too_large" });
    const stream = new ReadableStream({
      start(c) {
        for (let i = 0; i < 4; i++) c.enqueue(new TextEncoder().encode("a".repeat(512)));
        c.close();
      },
    });
    const streamed = new Request("http://x", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    await expect(readRawBody(streamed, 1024)).rejects.toMatchObject({ code: "payload_too_large" });
    expect((await readRawBody(new Request("http://x", { method: "POST", body: "ok" }), 1024)).toString()).toBe("ok");
  });
});
