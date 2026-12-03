import { randomBytes } from "node:crypto";
import { getTestDatabaseUrl } from "./test-db-url";

/**
 * Runs before every integration test file. Replaces process.env with a fully
 * synthetic configuration: no real Salla credentials are ever used by tests.
 */
const url = getTestDatabaseUrl();

export const TEST_KEY_1 = randomBytes(32).toString("base64");
export const TEST_KEY_2 = randomBytes(32).toString("base64");

Object.assign(process.env, {
  NODE_ENV: "test",
  LOG_LEVEL: "error",
  DATABASE_URL: url ?? "",
  APP_URL: "http://localhost:3000",
  SALLA_CLIENT_ID: "test-client-id",
  SALLA_CLIENT_SECRET: "test-client-secret",
  SALLA_WEBHOOK_SECRET: "test-webhook-secret-0123456789",
  SALLA_WEBHOOK_SECURITY_STRATEGY: "signature",
  SALLA_API_BASE_URL: "https://api.salla.test/admin/v2",
  SALLA_ACCOUNTS_BASE_URL: "https://accounts.salla.test",
  TOKEN_ENCRYPTION_KEYS: `k1:${TEST_KEY_1}`,
  TOKEN_ENCRYPTION_ACTIVE_KEY_ID: "k1",
  SESSION_SECRET: "test-session-secret-that-is-long-enough-123",
  SESSION_COOKIE_SAMESITE: "lax",
  DASHBOARD_DEV_LOGIN: "true",
  CRON_SECRET: "",
});
