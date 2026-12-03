import { getContainer } from "@/server/container";
import { readRawBody } from "@/shared/http/body";
import { json, withErrorHandling } from "@/shared/http/responses";

/**
 * Salla webhook receiver: configure `${APP_URL}/api/salla/webhooks` in the Partners Portal.
 *
 * 200 => event durably accepted (or a duplicate of one that was). Anything else makes
 * Salla retry (3 attempts, ~5 min apart), which is what we want for transient failures.
 */
export const POST = withErrorHandling("salla.webhooks", async (request) => {
  const c = getContainer();
  const rawBody = await readRawBody(request, c.config.webhook.maxBodyBytes);
  const result = await c.webhooks.receive(rawBody, request.headers);
  return json({ received: true, status: result.status, duplicate: result.duplicate });
});
