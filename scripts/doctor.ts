/**
 * `npm run doctor`: checks configuration and connectivity WITHOUT printing secret values.
 * Exit code 1 if a required item fails.
 */
import "./lib/load-env";
import { buildConfig, ConfigError } from "@/shared/config/env";
import { createPrismaClient } from "@/server/db/client";

type Level = "ok" | "warn" | "fail";
const results: { level: Level; name: string; detail: string }[] = [];
const add = (level: Level, name: string, detail = "") => results.push({ level, name, detail });

function check(name: string, fn: () => string | void, optional = false) {
  try {
    add("ok", name, fn() ?? "");
  } catch (e) {
    const msg = e instanceof ConfigError ? e.message : e instanceof Error ? e.message : String(e);
    add(optional ? "warn" : "fail", name, msg);
  }
}

async function main() {
  let cfg;
  try {
    cfg = buildConfig(process.env);
  } catch (e) {
    add("fail", "environment schema", e instanceof Error ? e.message : String(e));
    return report();
  }
  add("ok", "NODE_ENV", cfg.env.NODE_ENV);

  check("DATABASE_URL", () => {
    const u = new URL(cfg.databaseUrl);
    return `${u.hostname}:${u.port || 5432}${u.pathname}`;
  });
  check("APP_URL", () => {
    const u = cfg.appUrl;
    if (u.protocol !== "https:") add("warn", "APP_URL https", "Salla needs a public HTTPS URL for webhooks (use a tunnel in development)");
    return u.origin;
  });
  check("Salla client credentials", () => void cfg.salla, true);
  check("Webhook secret", () => `strategy=${cfg.webhook.strategy}`);
  check("Token encryption keys", () => {
    const k = cfg.encryption;
    return `active=${k.activeKeyId}, keys=${[...k.keys.keys()].join(",")}`;
  });
  check("Session secret", () => {
    const s = cfg.session;
    if (s.devLoginEnabled) add("warn", "DASHBOARD_DEV_LOGIN", "enabled (development only)");
    return `sameSite=${s.sameSite}, secure=${s.secureCookie}`;
  });
  if (!cfg.cronSecret) add("warn", "CRON_SECRET", "not set: /api/internal/jobs/run is disabled (fine if you run `npm run worker`)");

  if (cfg.env.DATABASE_URL) {
    const db = createPrismaClient(cfg.env.DATABASE_URL);
    try {
      await db.$queryRaw`SELECT 1`;
      add("ok", "database connection");
      const rows = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`;
      add("ok", "migrations applied", String(rows[0]?.n ?? 0));
      if (cfg.env.TOKEN_ENCRYPTION_KEYS) {
        const stale = await db.oAuthCredential.count({ where: { encryptionKeyId: { not: cfg.encryption.activeKeyId } } });
        if (stale > 0) add("warn", "key rotation", `${stale} credential(s) still use an old key: run npm run keys:rotate`);
      }
    } catch (e) {
      add("fail", "database", e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      await db.$disconnect();
    }
  }
  report();
}

function report() {
  const icon = { ok: "[ OK ]", warn: "[WARN]", fail: "[FAIL]" };
  for (const r of results) console.log(`${icon[r.level]} ${r.name}${r.detail ? `: ${r.detail}` : ""}`);
  const failed = results.some((r) => r.level === "fail");
  console.log(failed ? "\nDoctor found problems." : "\nAll required checks passed.");
  process.exitCode = failed ? 1 : 0;
}

main();
