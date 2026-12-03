import { Prisma } from "@/generated/prisma/client";
import type { Db, Tx } from "@/server/db/client";
import type { JobQueue } from "@/server/jobs/job-queue";
import { sha256Hex } from "@/server/security/tokens";
import { AppError } from "@/shared/errors/app-error";
import { parseJson } from "@/shared/http/body";
import { stripSecrets, type Logger } from "@/shared/logging/logger";
import { parseSallaTimestamp, webhookEnvelopeSchema, type WebhookEnvelope } from "@/modules/salla/salla.schemas";
import { verifySallaWebhook, type WebhookStrategy } from "@/modules/salla/webhook-signature";

/**
 * Webhook lifecycle:
 *   1. authenticate (signature over the RAW body), reject before any parsing/side effect
 *   2. validate the envelope
 *   3. ONE transaction: apply synchronous handler (lifecycle state) OR enqueue a job,
 *      and insert the event row keyed by sha256(rawBody)
 *   4. respond 200 only after commit => Salla's retry is our safety net if anything fails
 * A unique-key collision means "already accepted": the transaction rolls back and we
 * acknowledge with 200 again, so retries never double-apply.
 */

export interface SyncHandlerResult {
  merchantId: string | null;
  outcome: "applied" | "stale";
}
/** Runs inside the receiving transaction. Must be fast and DB-only (no network calls). */
export type SyncEventHandler = (tx: Tx, envelope: WebhookEnvelope, ctx: { eventAt: Date | undefined }) => Promise<SyncHandlerResult>;

export interface StoredWebhookEvent {
  id: string;
  eventType: string;
  merchantId: string | null;
  sallaMerchantId: bigint;
  payload: unknown;
}
/** Runs later in the worker. Must be idempotent. May call the Salla API. */
export type QueuedEventHandler = (event: StoredWebhookEvent, ctx: { logger: Logger }) => Promise<void>;

export interface WebhookRegistry {
  sync: Partial<Record<string, SyncEventHandler>>;
  queued: Partial<Record<string, QueuedEventHandler>>;
}

export interface WebhookServiceOptions {
  db: Db;
  jobs: JobQueue;
  logger: Logger;
  registry: WebhookRegistry;
  secret: () => { secret: string; strategy: WebhookStrategy };
  findMerchantId: (tx: Tx, sallaMerchantId: bigint) => Promise<string | null>;
}

export const WEBHOOK_JOB_TYPE = "webhook.process";

export type ReceiveResult = { status: "PROCESSED" | "QUEUED" | "IGNORED" | "STALE"; duplicate: boolean; eventId: string | null };

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export function createWebhookService(options: WebhookServiceOptions) {
  const { db, jobs, registry } = options;

  async function receive(rawBody: Buffer, headers: Headers): Promise<ReceiveResult> {
    const { secret, strategy } = options.secret();
    const verdict = verifySallaWebhook({ rawBody, headers, secret, strategy });
    if (!verdict.ok) {
      options.logger.warn("webhook rejected", { reason: verdict.reason });
      throw new AppError("unauthorized", "Invalid webhook signature");
    }

    const parsed = webhookEnvelopeSchema.safeParse(parseJson(rawBody));
    if (!parsed.success) throw new AppError("validation_failed", "Invalid webhook payload");
    const envelope = parsed.data;
    const deliveryKey = sha256Hex(rawBody);
    const eventAt = parseSallaTimestamp(envelope.created_at);
    const log = options.logger.child({ event: envelope.event, sallaMerchantId: envelope.merchant.toString() });

    try {
      const result = await db.$transaction(async (tx) => {
        const sync: SyncEventHandler | undefined = registry.sync[envelope.event];
        const queued: QueuedEventHandler | undefined = registry.queued[envelope.event];
        let merchantId: string | null;
        let status: ReceiveResult["status"];

        if (sync) {
          const r = await sync(tx, envelope, { eventAt });
          merchantId = r.merchantId;
          status = r.outcome === "stale" ? "STALE" : "PROCESSED";
        } else {
          merchantId = await options.findMerchantId(tx, envelope.merchant);
          status = queued ? "QUEUED" : "IGNORED";
        }

        const event = await tx.webhookEvent.create({
          data: {
            deliveryKey,
            eventType: envelope.event,
            sallaMerchantId: envelope.merchant,
            merchantId,
            status,
            // Tokens/secrets are stripped before storage (they live encrypted in oauth_credentials).
            payload: stripSecrets(JSON.parse(rawBody.toString("utf8"))) as Prisma.InputJsonValue,
            eventCreatedAt: eventAt ?? null,
          },
          select: { id: true },
        });

        if (status === "QUEUED") {
          await jobs.enqueue(tx, { type: WEBHOOK_JOB_TYPE, payload: { webhookEventId: event.id }, merchantId, webhookEventId: event.id });
        }
        return { status, duplicate: false, eventId: event.id };
      });
      log.info("webhook accepted", { status: result.status });
      return result;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const existing = await db.webhookEvent.update({
        where: { deliveryKey },
        data: { duplicateCount: { increment: 1 } },
        select: { id: true, status: true },
      });
      log.info("duplicate webhook delivery acknowledged", { eventId: existing.id });
      return { status: existing.status, duplicate: true, eventId: existing.id };
    }
  }

  /** Job handler that executes the queued handler for a stored event. */
  async function processQueued(webhookEventId: string, logger: Logger): Promise<void> {
    const event = await db.webhookEvent.findUnique({ where: { id: webhookEventId } });
    if (!event) return; // pruned; nothing to do
    const handler = registry.queued[event.eventType];
    if (!handler) return;
    await handler(
      { id: event.id, eventType: event.eventType, merchantId: event.merchantId, sallaMerchantId: event.sallaMerchantId, payload: event.payload },
      { logger },
    );
  }

  return { receive, processQueued };
}

export type WebhookService = ReturnType<typeof createWebhookService>;
