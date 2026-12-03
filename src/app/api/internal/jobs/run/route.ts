import { getContainer } from "@/server/container";
import { safeEqual } from "@/server/security/tokens";
import { AppError } from "@/shared/errors/app-error";
import { json, withErrorHandling } from "@/shared/http/responses";

/**
 * Runs one batch of due jobs. For platforms without long-running workers:
 * point a scheduler (e.g. a cron job) at it with `Authorization: Bearer <CRON_SECRET>`.
 * Returns 404 when CRON_SECRET is not set, so the endpoint doesn't exist by default.
 * Nothing calls this automatically: you must configure the scheduler yourself.
 */
export const POST = withErrorHandling("internal.jobs.run", async (request) => {
  const c = getContainer();
  const secret = c.config.cronSecret;
  if (!secret) throw new AppError("not_found", "Not found");
  const provided = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!safeEqual(provided, secret)) throw new AppError("unauthorized", "Unauthorized");
  const stats = await c.jobs.runOnce(c.jobHandlers, { limit: 20 });
  return json({ data: stats });
});
