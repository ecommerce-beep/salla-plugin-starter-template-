import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { computeSallaSignature, verifySallaWebhook } from "@/modules/salla/webhook-signature";

const secret = "webhook-secret-for-tests-123";
const body = Buffer.from('{"event":"order.created","merchant":123,"data":{"id":1}}');
const sign = (b: Buffer | string) => createHmac("sha256", secret).update(b).digest("hex");

describe("Salla webhook signature verification", () => {
  it("matches the documented algorithm: hex HMAC-SHA256 of the raw body", () => {
    expect(computeSallaSignature(secret, body)).toBe(sign(body));
    expect(computeSallaSignature(secret, body)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("accepts a valid signature (case-insensitive hex)", () => {
    const headers = new Headers({ "x-salla-signature": sign(body).toUpperCase(), "x-salla-security-strategy": "Signature" });
    expect(verifySallaWebhook({ rawBody: body, headers, secret, strategy: "signature" })).toEqual({ ok: true });
  });

  it("rejects a missing signature", () => {
    expect(verifySallaWebhook({ rawBody: body, headers: new Headers(), secret, strategy: "signature" })).toEqual({ ok: false, reason: "missing_header" });
  });

  it("rejects a signature made with another secret", () => {
    const headers = new Headers({ "x-salla-signature": createHmac("sha256", "other").update(body).digest("hex") });
    expect(verifySallaWebhook({ rawBody: body, headers, secret, strategy: "signature" }).ok).toBe(false);
  });

  it("rejects a body modified after signing (even one byte or whitespace)", () => {
    const headers = new Headers({ "x-salla-signature": sign(body) });
    const tampered = Buffer.from(body.toString().replace("123", "124"));
    const reformatted = Buffer.from(JSON.stringify(JSON.parse(body.toString()), null, 2));
    expect(verifySallaWebhook({ rawBody: tampered, headers, secret, strategy: "signature" }).ok).toBe(false);
    expect(verifySallaWebhook({ rawBody: reformatted, headers, secret, strategy: "signature" }).ok).toBe(false);
  });

  it("rejects truncated / wrong-length signatures without throwing", () => {
    const headers = new Headers({ "x-salla-signature": sign(body).slice(0, 10) });
    expect(verifySallaWebhook({ rawBody: body, headers, secret, strategy: "signature" }).ok).toBe(false);
  });

  it("rejects a strategy downgrade (announced token while configured for signature)", () => {
    const headers = new Headers({ "x-salla-signature": secret, "x-salla-security-strategy": "Token" });
    expect(verifySallaWebhook({ rawBody: body, headers, secret, strategy: "signature" })).toEqual({ ok: false, reason: "strategy_mismatch" });
  });

  it("token strategy: accepts the token in Authorization (Bearer) or X-Salla-Signature", () => {
    expect(verifySallaWebhook({ rawBody: body, headers: new Headers({ authorization: `Bearer ${secret}` }), secret, strategy: "token" }).ok).toBe(true);
    expect(verifySallaWebhook({ rawBody: body, headers: new Headers({ "x-salla-signature": secret }), secret, strategy: "token" }).ok).toBe(true);
    expect(verifySallaWebhook({ rawBody: body, headers: new Headers({ authorization: "Bearer nope" }), secret, strategy: "token" }).ok).toBe(false);
  });
});
