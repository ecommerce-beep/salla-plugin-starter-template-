import type { Container } from "@/server/container";
import { AppError } from "@/shared/errors/app-error";
import { readCookie, sessionCookieName, type CookieSettings } from "./cookies";
import type { ResolvedSession } from "./session.service";

/**
 * Authorization boundary for dashboard API routes. Every dashboard route calls
 * `requireSession`, and state-changing routes also call `requireCsrf`.
 * The returned merchantId is the ONLY merchant id the route may use.
 */

export function cookieSettings(c: Container): CookieSettings {
  const s = c.config.session;
  return { secure: s.secureCookie, sameSite: s.sameSite };
}

export function sessionTokenFrom(request: Request, c: Container): string | undefined {
  return readCookie(request.headers.get("cookie"), sessionCookieName(cookieSettings(c).secure));
}

export async function requireSession(request: Request, c: Container): Promise<ResolvedSession> {
  const session = await c.sessions.resolve(sessionTokenFrom(request, c));
  if (!session) throw new AppError("unauthorized", "Authentication required");
  return session;
}

/**
 * CSRF defence for cookie-authenticated, state-changing requests:
 *  1. Origin (or Referer) must be our own APP_URL origin.
 *  2. `X-CSRF-Token` must equal the HMAC bound to this session.
 * (SameSite cookies alone are not enough when SameSite=None is used for the Salla iframe.)
 */
export function requireCsrf(request: Request, session: ResolvedSession, c: Container): void {
  const expectedOrigin = c.config.appUrl.origin;
  const origin = request.headers.get("origin");
  let source = origin;
  if (!source) {
    const referer = request.headers.get("referer");
    try {
      source = referer ? new URL(referer).origin : null;
    } catch {
      source = null;
    }
  }
  if (source !== expectedOrigin) throw new AppError("forbidden", "Cross-site request blocked");
  if (!c.sessions.verifyCsrf(session.sessionId, request.headers.get("x-csrf-token"))) {
    throw new AppError("forbidden", "Invalid CSRF token");
  }
}
