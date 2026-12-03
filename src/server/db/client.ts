import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { getConfig } from "@/shared/config/env";

export type Db = PrismaClient;
/** The client type available inside `db.$transaction(async (tx) => ...)`. */
export type Tx = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;

export function createPrismaClient(connectionString: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString, max: 10 });
  return new PrismaClient({ adapter });
}

const globalForPrisma = globalThis as unknown as { __prisma?: PrismaClient };

/**
 * Lazily created singleton. Lazy so that importing modules never needs a DB,
 * and cached on globalThis so Next.js dev hot-reload doesn't leak pools.
 */
export function getDb(): PrismaClient {
  globalForPrisma.__prisma ??= createPrismaClient(getConfig().databaseUrl);
  return globalForPrisma.__prisma;
}

export async function disconnectDb(): Promise<void> {
  await globalForPrisma.__prisma?.$disconnect();
  globalForPrisma.__prisma = undefined;
}
