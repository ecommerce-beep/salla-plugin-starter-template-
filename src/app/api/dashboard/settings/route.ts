import { getContainer } from "@/server/container";
import { readJsonBody } from "@/shared/http/body";
import { json, withErrorHandling } from "@/shared/http/responses";
import { requireCsrf, requireSession } from "@/modules/auth/request-auth";
import { updateSettingsSchema } from "@/modules/settings/settings.schema";

export const GET = withErrorHandling("dashboard.settings.get", async (request) => {
  const c = getContainer();
  const session = await requireSession(request, c);
  return json({ data: await c.settings.get(session.merchantId) });
});

export const PUT = withErrorHandling("dashboard.settings.put", async (request) => {
  const c = getContainer();
  const session = await requireSession(request, c);
  requireCsrf(request, session, c);
  const input = updateSettingsSchema.parse(await readJsonBody(request));
  // merchantId comes from the verified session only; the body schema is strict and has no such field.
  return json({ data: await c.settings.update(session.merchantId, input.version, input.values) });
});
