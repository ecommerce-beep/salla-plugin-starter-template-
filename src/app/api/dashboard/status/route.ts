import { getContainer } from "@/server/container";
import { AppError } from "@/shared/errors/app-error";
import { json, withErrorHandling } from "@/shared/http/responses";
import { requireSession } from "@/modules/auth/request-auth";
import { getConnectionStatus } from "@/modules/merchants/merchant-status";

export const GET = withErrorHandling("dashboard.status", async (request) => {
  const c = getContainer();
  const session = await requireSession(request, c);
  const status = await getConnectionStatus(c, session.merchantId);
  if (!status) throw new AppError("not_found", "Merchant not found");
  return json({ data: status });
});
