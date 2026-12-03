import { getContainer } from "@/server/container";
import { AppError } from "@/shared/errors/app-error";
import { json, withErrorHandling } from "@/shared/http/responses";
import { requireSession } from "@/modules/auth/request-auth";
import { SallaApiError } from "@/modules/salla/api-client";

/**
 * Example of a basic Salla API call: GET /store/info for the session's merchant.
 * Requires the store-info read scope on your app (check the scope name in the Partners Portal).
 * Only a whitelisted subset of fields is returned to the browser.
 */
interface StoreInfoResponse {
  data?: { id?: number | string; name?: string; domain?: string; plan?: string; currency?: string };
}

export const GET = withErrorHandling("dashboard.store-info", async (request) => {
  const c = getContainer();
  const session = await requireSession(request, c);
  try {
    const res = await c.sallaApi.request<StoreInfoResponse>(session.merchantId, { path: "/store/info" });
    const d = res.data ?? {};
    return json({ data: { id: d.id ?? null, name: d.name ?? null, domain: d.domain ?? null, plan: d.plan ?? null, currency: d.currency ?? null } });
  } catch (err) {
    if (err instanceof SallaApiError) {
      if (err.isRateLimited) throw new AppError("rate_limited", "Salla rate limit reached, try again shortly", { details: err.retryAfterSeconds });
      throw new AppError("upstream_error", "Salla API request failed", { cause: err });
    }
    throw err;
  }
});
