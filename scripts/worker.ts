/**
 * Job worker.
 *   npm run worker            -> long-running loop (Ctrl+C to stop gracefully)
 *   npm run jobs:run-once     -> process one batch and exit (for cron/schedulers)
 *
 * This process is NOT started by `npm run dev`/`npm start`. In production you must
 * run it as its own process/service (or schedule jobs:run-once / the cron endpoint).
 */
import "./lib/load-env";
import { randomUUID } from "node:crypto";
import { getContainer } from "@/server/container";
import { disconnectDb } from "@/server/db/client";

const once = process.argv.includes("--once");
const workerId = `worker-${process.pid}-${randomUUID().slice(0, 8)}`;
let stopping = false;

async function main() {
  const c = getContainer();
  const log = c.logger.child({ workerId });
  process.on("SIGINT", () => (stopping = true));
  process.on("SIGTERM", () => (stopping = true));

  log.info(once ? "running one batch" : "worker started");
  do {
    const stats = await c.jobs.runOnce(c.jobHandlers, { limit: 20, workerId });
    if (stats.claimed > 0 || once) log.info("batch finished", stats);
    if (once) break;
    if (stats.claimed === 0) await new Promise((r) => setTimeout(r, 2000));
  } while (!stopping);
  log.info("worker stopped");
}

main()
  .catch((err) => {
    getContainer().logger.error("worker crashed", { err });
    process.exitCode = 1;
  })
  .finally(() => disconnectDb());
