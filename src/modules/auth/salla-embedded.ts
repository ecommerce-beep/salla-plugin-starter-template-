import { AppError } from "@/shared/errors/app-error";

/**
 * Salla embedded-dashboard authentication: INTENTIONALLY NOT IMPLEMENTED (fails closed).
 *
 * When the app's dashboard is opened from the Salla merchant panel, Salla must give us
 * something we can verify server-side (a signed token or an introspection endpoint)
 * proving which merchant/user is looking at the page. At the time this template was
 * written, that mechanism could not be confirmed from the public docs
 * (https://docs.salla.dev), so no trust is derived from query parameters such as
 * `?merchant=123`. Accepting them would let anyone open any store's dashboard.
 *
 * To complete it:
 *  1. Read the current Salla docs for Embedded Apps / App SDK and find the server-side
 *     verification step (JWT signature + issuer/audience/expiry, or an introspection API).
 *  2. Implement `verifySallaEmbeddedToken` to return the verified Salla merchant id.
 *  3. In /api/auth/salla/embedded, call it, look up the ACTIVE merchant, and create a
 *     session with method "salla-embedded" (see SessionService.createSession).
 *  4. Set SESSION_COOKIE_SAMESITE=none (HTTPS required) so the cookie works inside the iframe.
 *  5. Add tests with a forged/expired token BEFORE enabling it.
 */
export async function verifySallaEmbeddedToken(token: string): Promise<{ sallaMerchantId: bigint }> {
  void token;
  throw new AppError("not_implemented", "Salla embedded dashboard authentication is not configured");
}
