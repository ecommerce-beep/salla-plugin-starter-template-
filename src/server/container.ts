import { getConfig, type AppConfig } from "@/shared/config/env";
import { logger as rootLogger, type Logger } from "@/shared/logging/logger";
import { getDb, type Db } from "@/server/db/client";
import { createEncryptor, type Encryptor } from "@/server/security/encryption";
import { createJobQueue, type JobHandlers, type JobQueue } from "@/server/jobs/job-queue";
import { createCredentialService, type CredentialService } from "@/modules/merchants/credential.service";
import { createMerchantLifecycleService, type MerchantLifecycleService } from "@/modules/merchants/merchant-lifecycle.service";
import { createOAuthClient } from "@/modules/salla/oauth-client";
import { createSallaApiClient, type SallaApiClient } from "@/modules/salla/api-client";
import { createWebhookService, WEBHOOK_JOB_TYPE, type WebhookService } from "@/modules/webhooks/webhook.service";
import { buildWebhookRegistry } from "@/modules/webhooks/event-handlers";
import { createSessionService, type SessionService } from "@/modules/auth/session.service";
import { createSettingsService, type SettingsService } from "@/modules/settings/settings.service";

/**
 * Composition root. Wires modules together once; Route Handlers, pages, scripts and
 * tests all get services from here. Everything is lazy so a missing credential only
 * breaks the feature that needs it (and the health check can report it).
 */
export interface Container {
  config: AppConfig;
  logger: Logger;
  db: Db;
  encryptor: Encryptor;
  credentials: CredentialService;
  lifecycle: MerchantLifecycleService;
  webhooks: WebhookService;
  jobs: JobQueue;
  jobHandlers: JobHandlers;
  sessions: SessionService;
  settings: SettingsService;
  sallaApi: SallaApiClient;
}

export interface ContainerOverrides {
  config?: AppConfig;
  db?: Db;
  logger?: Logger;
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export function createContainer(o: ContainerOverrides = {}): Container {
  const memo = new Map<string, unknown>();
  const lazy = <T>(key: string, make: () => T): T => {
    if (!memo.has(key)) memo.set(key, make());
    return memo.get(key) as T;
  };
  const config = () => o.config ?? getConfig();

  const c: Container = {
    get config() {
      return config();
    },
    get logger() {
      return o.logger ?? rootLogger;
    },
    get db() {
      return o.db ?? getDb();
    },
    get encryptor() {
      return lazy("encryptor", () => createEncryptor(config().encryption));
    },
    get credentials() {
      return lazy("credentials", () =>
        createCredentialService({
          db: c.db,
          encryptor: c.encryptor,
          logger: c.logger,
          now: o.now,
          sleep: o.sleep,
          oauth: () =>
            lazy("oauth", () => {
              const s = config().salla;
              return createOAuthClient({ ...s, fetch: o.fetch, now: o.now });
            }),
        }),
      );
    },
    get lifecycle() {
      return lazy("lifecycle", () => createMerchantLifecycleService({ credentials: c.credentials, now: o.now }));
    },
    get jobs() {
      return lazy("jobs", () => createJobQueue({ db: c.db, logger: c.logger }));
    },
    get webhooks() {
      return lazy("webhooks", () =>
        createWebhookService({
          db: c.db,
          jobs: c.jobs,
          logger: c.logger.child({ module: "webhooks" }),
          registry: buildWebhookRegistry({ lifecycle: c.lifecycle, now: o.now }),
          secret: () => config().webhook,
          findMerchantId: (tx, id) => c.lifecycle.findMerchantId(tx, id),
        }),
      );
    },
    get jobHandlers() {
      return lazy<JobHandlers>("jobHandlers", () => ({
        [WEBHOOK_JOB_TYPE]: async (job, { logger }) => {
          const id = (job.payload as { webhookEventId?: string }).webhookEventId;
          if (!id) throw new Error("webhook job without webhookEventId");
          await c.webhooks.processQueued(id, logger);
        },
        // Register your own job types here.
      }));
    },
    get sessions() {
      return lazy("sessions", () =>
        createSessionService({ db: c.db, secret: () => config().session.secret, ttlHours: () => config().session.ttlHours, now: o.now }),
      );
    },
    get settings() {
      return lazy("settings", () => createSettingsService({ db: c.db }));
    },
    get sallaApi() {
      return lazy("sallaApi", () =>
        createSallaApiClient({
          baseUrl: config().env.SALLA_API_BASE_URL,
          timeoutMs: config().env.SALLA_API_TIMEOUT_MS,
          tokens: c.credentials.tokenProvider,
          logger: c.logger.child({ module: "salla-api" }),
          fetch: o.fetch,
          sleep: o.sleep,
        }),
      );
    },
  };
  return c;
}

let current: Container | undefined;

export function getContainer(): Container {
  current ??= createContainer();
  return current;
}

/** Tests replace the container (e.g. with a mocked fetch); pass undefined to reset. */
export function setContainerForTests(container: Container | undefined): void {
  current = container;
}
