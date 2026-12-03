import { randomUUID } from "node:crypto";
import type { Db, Tx } from "@/server/db/client";
import type { Prisma } from "@/generated/prisma/client";
import type { Logger } from "@/shared/logging/logger";

/**
 * A small Postgres-backed job queue.
 *
 * Why not fire-and-forget inside the webhook request? Serverless platforms may freeze
 * the function right after the response, losing the work. Jobs are written in the
 * same transaction as the webhook record, so acceptance is durable, and executed by
 * a worker (`npm run worker`) or a cron call to POST /api/internal/jobs/run.
 *
 * Claiming uses `FOR UPDATE SKIP LOCKED`, so many workers can run safely in parallel.
 * A job whose worker died is reclaimed once `locked_until` passes.
 * Handlers must be idempotent: a job can run more than once (at-least-once delivery).
 */

export interface ClaimedJob {
  id: string;
  type: string;
  payload: unknown;
  merchantId: string | null;
  attempts: number;
  maxAttempts: number;
}

export type JobHandler = (job: ClaimedJob, ctx: { logger: Logger }) => Promise<void>;
export type JobHandlers = Record<string, JobHandler>;

export interface EnqueueInput {
  type: string;
  payload: Prisma.InputJsonValue;
  merchantId?: string | null;
  webhookEventId?: string | null;
  runAt?: Date;
  maxAttempts?: number;
}

export function backoffMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 60 * 60_000);
}

export function createJobQueue(deps: { db: Db; logger: Logger; lockMs?: number }) {
  const lockMs = deps.lockMs ?? 5 * 60_000;

  async function enqueue(tx: Tx, input: EnqueueInput) {
    return tx.job.create({
      data: {
        type: input.type,
        payload: input.payload,
        merchantId: input.merchantId ?? null,
        webhookEventId: input.webhookEventId ?? null,
        runAt: input.runAt ?? new Date(),
        maxAttempts: input.maxAttempts ?? 5,
      },
      select: { id: true },
    });
  }

  async function claim(workerId: string, limit: number): Promise<ClaimedJob[]> {
    const rows = await deps.db.$queryRaw<
      { id: string; type: string; payload: unknown; merchant_id: string | null; attempts: number; max_attempts: number }[]
    >`
      UPDATE "jobs" SET
        "status" = 'RUNNING'::"JobStatus",
        "locked_by" = ${workerId},
        "locked_until" = now() + (${lockMs}::int * interval '1 millisecond'),
        "attempts" = "attempts" + 1,
        "updated_at" = now()
      WHERE "id" IN (
        SELECT "id" FROM "jobs"
        WHERE ("status" = 'PENDING'::"JobStatus" AND "run_at" <= now())
           OR ("status" = 'RUNNING'::"JobStatus" AND "locked_until" < now())
        ORDER BY "run_at"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id", "type", "payload", "merchant_id", "attempts", "max_attempts"`;
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      payload: r.payload,
      merchantId: r.merchant_id,
      attempts: r.attempts,
      maxAttempts: r.max_attempts,
    }));
  }

  async function complete(job: ClaimedJob, workerId: string) {
    await deps.db.job.updateMany({
      where: { id: job.id, lockedBy: workerId, status: "RUNNING" },
      data: { status: "SUCCEEDED", completedAt: new Date(), lockedBy: null, lockedUntil: null, lastError: null },
    });
  }

  async function fail(job: ClaimedJob, workerId: string, error: unknown) {
    const message = (error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error").slice(0, 500);
    const dead = job.attempts >= job.maxAttempts;
    await deps.db.job.updateMany({
      where: { id: job.id, lockedBy: workerId, status: "RUNNING" },
      data: {
        status: dead ? "DEAD" : "PENDING",
        runAt: dead ? undefined : new Date(Date.now() + backoffMs(job.attempts)),
        lockedBy: null,
        lockedUntil: null,
        lastError: message,
      },
    });
    return dead;
  }

  /** Claims and runs up to `limit` due jobs once. Safe to call concurrently. */
  async function runOnce(handlers: JobHandlers, opts: { limit?: number; workerId?: string } = {}) {
    const workerId = opts.workerId ?? `worker-${randomUUID()}`;
    const jobs = await claim(workerId, opts.limit ?? 10);
    const stats = { claimed: jobs.length, succeeded: 0, retried: 0, dead: 0 };
    for (const job of jobs) {
      const log = deps.logger.child({ jobId: job.id, jobType: job.type, attempt: job.attempts });
      const handler = handlers[job.type];
      try {
        if (!handler) throw new Error(`No handler registered for job type "${job.type}"`);
        await handler(job, { logger: log });
        await complete(job, workerId);
        stats.succeeded++;
      } catch (err) {
        const dead = await fail(job, workerId, err);
        if (dead) stats.dead++;
        else stats.retried++;
        log.error(dead ? "job failed permanently" : "job failed, will retry", { err });
      }
    }
    return stats;
  }

  return { enqueue, claim, complete, fail, runOnce };
}

export type JobQueue = ReturnType<typeof createJobQueue>;
