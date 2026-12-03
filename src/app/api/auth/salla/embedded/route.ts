import { withErrorHandling } from "@/shared/http/responses";
import { verifySallaEmbeddedToken } from "@/modules/auth/salla-embedded";

/**
 * Placeholder for Salla embedded-dashboard sign-in. Fails closed (501) until
 * verifySallaEmbeddedToken is implemented. See src/modules/auth/salla-embedded.ts.
 */
export const POST = withErrorHandling("auth.salla-embedded", async (request) => {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  await verifySallaEmbeddedToken(token); // throws not_implemented
  return new Response(null, { status: 500 });
});
