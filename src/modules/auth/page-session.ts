import "server-only";
import { cookies } from "next/headers";
import { getContainer } from "@/server/container";
import { sessionCookieName } from "./cookies";
import type { ResolvedSession } from "./session.service";

/**
 * Session lookup for Server Components (Data Access Layer entry point).
 * With Cache Components this reads request data, so callers must sit inside <Suspense>.
 * Returns null (never throws) when there is no valid session: pages render a sign-in notice.
 */
export async function getPageSession(): Promise<ResolvedSession | null> {
  const c = getContainer();
  const token = (await cookies()).get(sessionCookieName(c.config.session.secureCookie))?.value;
  return c.sessions.resolve(token);
}
