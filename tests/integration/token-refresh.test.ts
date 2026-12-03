import { afterAll, beforeEach, expect, it } from "vitest";
import { createCredentialService } from "@/modules/merchants/credential.service";
import { SallaOAuthError, type OAuthClient, type TokenSet } from "@/modules/salla/oauth-client";
import { describeDb, installMerchant, makeContainer, resetDb, silentLogger, testDb } from "../helpers/integration";

/**
 * Refresh tokens are single-use at Salla: two concurrent refreshes with the same
 * token revoke the grant. These tests simulate several independent processes
 * (separate service instances sharing only the database) racing to refresh.
 */

let refreshCalls: string[] = [];
let mode: "ok" | "invalid_grant" | "transient" = "ok";

const fakeOAuth: OAuthClient = {
  async refresh(refreshToken: string): Promise<TokenSet> {
    refreshCalls.push(refreshToken);
    await new Promise((r) => setTimeout(r, 150)); // make the race window real
    if (mode === "invalid_grant") throw new SallaOAuthError("invalid_grant", 400, "invalid_grant");
    if (mode === "transient") throw new SallaOAuthError("transient", 503, "unavailable");
    const n = refreshCalls.length;
    return { accessToken: `ory_at_refreshed_${n}_xxxxxxxx`, refreshToken: `ory_rt_refreshed_${n}_xxxxxxxx`, expiresAt: new Date(Date.now() + 14 * 86400_000), scope: "settings.read offline_access", tokenType: "bearer" };
  },
};

function process_(id: number) {
  const c = makeContainer();
  return createCredentialService({ db: testDb(), encryptor: c.encryptor, logger: silentLogger, oauth: () => fakeOAuth, pollIntervalMs: 20, leaseMs: 10_000 + id });
}

async function expireToken(merchantId: string) {
  await testDb().oAuthCredential.update({ where: { merchantId }, data: { accessTokenExpiresAt: new Date(Date.now() - 1000) } });
}

describeDb("token refresh coordination", () => {
  beforeEach(async () => {
    await resetDb();
    refreshCalls = [];
    mode = "ok";
  });
  afterAll(async () => {
    await testDb().$disconnect();
  });

  it("returns the stored token without refreshing while it is valid", async () => {
    const merchantId = await installMerchant(makeContainer(), 1, { access_token: "ory_at_still_valid_token" });
    expect(await process_(1).getAccessToken(merchantId)).toBe("ory_at_still_valid_token");
    expect(refreshCalls).toHaveLength(0);
  });

  it("20 concurrent callers across 4 'processes' cause exactly ONE refresh and all get the new token", async () => {
    const merchantId = await installMerchant(makeContainer(), 2, { refresh_token: "ory_rt_original_single_use" });
    await expireToken(merchantId);
    const services = [process_(1), process_(2), process_(3), process_(4)];
    const tokens = await Promise.all(Array.from({ length: 20 }, (_, i) => services[i % 4].getAccessToken(merchantId)));

    expect(refreshCalls).toEqual(["ory_rt_original_single_use"]);
    expect(new Set(tokens)).toEqual(new Set(["ory_at_refreshed_1_xxxxxxxx"]));
    const cred = await testDb().oAuthCredential.findUniqueOrThrow({ where: { merchantId } });
    expect(cred).toMatchObject({ version: 2, refreshLockOwner: null, refreshFailureCount: 0 });
    expect(cred.refreshTokenEncrypted).not.toContain("ory_rt_refreshed_1");

    // The rotated refresh token is the one used next time.
    await expireToken(merchantId);
    await process_(9).getAccessToken(merchantId);
    expect(refreshCalls).toEqual(["ory_rt_original_single_use", "ory_rt_refreshed_1_xxxxxxxx"]);
  });

  it("forceRefresh after a 401 does not refresh again if another process already replaced the token", async () => {
    const merchantId = await installMerchant(makeContainer(), 3, { access_token: "ory_at_rejected_token_1" });
    const svc = process_(1);
    const fresh = await svc.forceRefresh(merchantId, "ory_at_rejected_token_1");
    expect(fresh).toBe("ory_at_refreshed_1_xxxxxxxx");
    // A second process still holding the old (rejected) token must not trigger another refresh.
    expect(await process_(2).forceRefresh(merchantId, "ory_at_rejected_token_1")).toBe("ory_at_refreshed_1_xxxxxxxx");
    expect(refreshCalls).toHaveLength(1);
  });

  it("invalid_grant marks the credential REAUTH_REQUIRED and never retries the dead token", async () => {
    const merchantId = await installMerchant(makeContainer(), 4);
    await expireToken(merchantId);
    mode = "invalid_grant";
    await expect(process_(1).getAccessToken(merchantId)).rejects.toMatchObject({ code: "reauthorization_required" });
    const cred = await testDb().oAuthCredential.findUniqueOrThrow({ where: { merchantId } });
    expect(cred).toMatchObject({ status: "REAUTH_REQUIRED", lastRefreshError: "invalid_grant", refreshLockOwner: null });
    await expect(process_(2).getAccessToken(merchantId)).rejects.toMatchObject({ code: "reauthorization_required" });
    expect(refreshCalls).toHaveLength(1);
  });

  it("transient failures release the lease, record the failure, and allow a later retry", async () => {
    const merchantId = await installMerchant(makeContainer(), 5);
    await expireToken(merchantId);
    mode = "transient";
    await expect(process_(1).getAccessToken(merchantId)).rejects.toMatchObject({ code: "upstream_error" });
    expect(await testDb().oAuthCredential.findUniqueOrThrow({ where: { merchantId } })).toMatchObject({
      status: "ACTIVE",
      refreshLockOwner: null,
      refreshFailureCount: 1,
      lastRefreshError: "transient",
    });
    mode = "ok";
    expect(await process_(1).getAccessToken(merchantId)).toBe("ory_at_refreshed_2_xxxxxxxx");
  });

  it("an expired lease left by a crashed process is taken over", async () => {
    const merchantId = await installMerchant(makeContainer(), 6);
    await expireToken(merchantId);
    await testDb().oAuthCredential.update({ where: { merchantId }, data: { refreshLockOwner: "dead-process", refreshLockExpiresAt: new Date(Date.now() - 1) } });
    expect(await process_(1).getAccessToken(merchantId)).toBe("ory_at_refreshed_1_xxxxxxxx");
  });

  it("missing Salla client credentials fail as a configuration error without taking the lease", async () => {
    const c = makeContainer({ env: { SALLA_CLIENT_ID: "" } });
    const merchantId = await installMerchant(c, 8);
    await expireToken(merchantId);
    await expect(c.credentials.getAccessToken(merchantId)).rejects.toMatchObject({ name: "ConfigError", missing: ["SALLA_CLIENT_ID"] });
    expect(await testDb().oAuthCredential.findUniqueOrThrow({ where: { merchantId } })).toMatchObject({ refreshLockOwner: null, refreshFailureCount: 0, version: 1 });
  });

  it("a credential without a refresh token requires re-authorization", async () => {
    const merchantId = await installMerchant(makeContainer(), 7);
    await testDb().oAuthCredential.update({ where: { merchantId }, data: { refreshTokenEncrypted: null, accessTokenExpiresAt: new Date(0) } });
    await expect(process_(1).getAccessToken(merchantId)).rejects.toMatchObject({ code: "reauthorization_required" });
    expect(refreshCalls).toHaveLength(0);
  });
});
