import { connection } from "next/server";
import { getContainer } from "@/server/container";
import { json } from "@/shared/http/responses";

/**
 * Liveness + database readiness. Public, so it reveals nothing about configuration
 * (use `npm run doctor` for that). Returns 503 when the database is unreachable.
 */
export async function GET() {
  await connection(); // never prerender: this must reflect the live database
  let database: "ok" | "unavailable" = "ok";
  try {
    await getContainer().db.$queryRaw`SELECT 1`;
  } catch (err) {
    database = "unavailable";
    getContainer().logger.error("health check: database unavailable", { err: err instanceof Error ? err.name : "unknown" });
  }
  const ok = database === "ok";
  return json({ status: ok ? "ok" : "degraded", checks: { database }, time: new Date().toISOString() }, { status: ok ? 200 : 503 });
}
