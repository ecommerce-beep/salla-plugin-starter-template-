import { getContainer } from "@/server/container";
import { AppError } from "@/shared/errors/app-error";
import { withErrorHandling } from "@/shared/http/responses";
import { serializeSessionCookie } from "@/modules/auth/cookies";
import { cookieSettings } from "@/modules/auth/request-auth";

/**
 * DEVELOPMENT ONLY: exchanges a one-time login token (printed by `npm run dev:login-link`)
 * for a dashboard session. Disabled unless DASHBOARD_DEV_LOGIN=true, and always
 * disabled when NODE_ENV=production (config validation refuses that combination).
 */
export const GET = withErrorHandling("auth.dev-login", async (request) => {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  const c = getContainer();
  if (!c.config.session.devLoginEnabled) throw new AppError("not_found", "Not found");

  const session = await c.sessions.consumeLoginToken(token);

  return new Response(null, {
    status: 303,
    headers: {
      Location: new URL("/dashboard", c.config.appUrl).toString(),
      "Set-Cookie": serializeSessionCookie(session.token, session.expiresAt, cookieSettings(c)),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
});
