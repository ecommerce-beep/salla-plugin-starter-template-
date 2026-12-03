import { getContainer } from "@/server/container";
import { json, withErrorHandling } from "@/shared/http/responses";
import { clearSessionCookie } from "@/modules/auth/cookies";
import { cookieSettings, requireCsrf, requireSession, sessionTokenFrom } from "@/modules/auth/request-auth";

export const POST = withErrorHandling("auth.logout", async (request) => {
  const c = getContainer();
  const session = await requireSession(request, c);
  requireCsrf(request, session, c);
  await c.sessions.revoke(sessionTokenFrom(request, c)!);
  return json({ ok: true }, { headers: { "Set-Cookie": clearSessionCookie(cookieSettings(c)) } });
});
