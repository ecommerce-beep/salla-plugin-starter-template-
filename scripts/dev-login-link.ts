/**
 * DEVELOPMENT ONLY. Prints a one-time (10 minute) dashboard login link for an
 * installed merchant:   npm run dev:login-link -- <salla-merchant-id>
 *
 * Anyone with shell + database access can already read all data, so this does not
 * widen access; it is still refused when NODE_ENV=production or DASHBOARD_DEV_LOGIN is off.
 */
import "./lib/load-env";
import { getContainer } from "@/server/container";
import { disconnectDb } from "@/server/db/client";

async function main() {
  const arg = process.argv[2];
  if (!arg || !/^\d{1,20}$/.test(arg)) {
    console.error("Usage: npm run dev:login-link -- <salla-merchant-id>");
    process.exitCode = 1;
    return;
  }
  const c = getContainer();
  if (!c.config.session.devLoginEnabled) {
    console.error("Refused: set DASHBOARD_DEV_LOGIN=true in .env.local (never in production).");
    process.exitCode = 1;
    return;
  }
  const { token, expiresAt } = await c.sessions.createLoginToken(BigInt(arg));
  const url = new URL("/api/auth/dev-login", c.config.appUrl);
  url.searchParams.set("token", token);
  console.log(`One-time login link (expires ${expiresAt.toISOString()}):\n${url.toString()}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => disconnectDb());
