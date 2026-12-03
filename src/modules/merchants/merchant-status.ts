import type { Db } from "@/server/db/client";
import type { CredentialService } from "./credential.service";

/** Safe DTO for the dashboard. Contains no token material and only the session's own merchant. */
export interface ConnectionStatusDto {
  merchant: {
    sallaMerchantId: string;
    status: "ACTIVE" | "UNINSTALLED";
    storeType: string | null;
    installedAt: string | null;
  };
  connection: {
    state: "connected" | "token_expired" | "reauthorization_required" | "not_authorized";
    scopes: string[];
    accessTokenExpiresAt: string | null;
    lastRefreshedAt: string | null;
    canRefresh: boolean;
  };
}

export async function getConnectionStatus(deps: { db: Db; credentials: CredentialService; now?: () => Date }, merchantId: string): Promise<ConnectionStatusDto | null> {
  const merchant = await deps.db.merchant.findUnique({
    where: { id: merchantId },
    select: { sallaMerchantId: true, status: true, storeType: true, installedAt: true },
  });
  if (!merchant) return null;
  const cred = await deps.credentials.getStatus(merchantId);
  const now = (deps.now ?? (() => new Date()))();

  let state: ConnectionStatusDto["connection"]["state"] = "not_authorized";
  if (cred?.status === "REAUTH_REQUIRED") state = "reauthorization_required";
  else if (cred) state = new Date(cred.accessTokenExpiresAt) > now ? "connected" : "token_expired";

  return {
    merchant: {
      sallaMerchantId: merchant.sallaMerchantId.toString(),
      status: merchant.status,
      storeType: merchant.storeType,
      installedAt: merchant.installedAt?.toISOString() ?? null,
    },
    connection: {
      state,
      scopes: cred?.scopes ?? [],
      accessTokenExpiresAt: cred?.accessTokenExpiresAt ?? null,
      lastRefreshedAt: cred?.lastRefreshedAt ?? null,
      canRefresh: cred?.canRefresh ?? false,
    },
  };
}
