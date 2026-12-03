import { execSync } from "node:child_process";
import pg from "pg";
import { getTestDatabaseUrl } from "./test-db-url";

/**
 * Prepares the disposable test database once per run:
 *  1. creates it if it does not exist (requires CREATEDB privilege; otherwise create it manually)
 *  2. applies all migrations with `prisma migrate deploy` (non-destructive; never `reset`)
 */
export default async function setup() {
  const url = getTestDatabaseUrl();
  if (!url) {
    console.warn("\n[integration] TEST_DATABASE_URL is not set: integration tests will be SKIPPED.\n");
    return;
  }
  if (process.env.DATABASE_URL?.trim() === url) {
    throw new Error("Refusing to run integration tests: TEST_DATABASE_URL must differ from DATABASE_URL.");
  }
  const target = new URL(url);
  const dbName = decodeURIComponent(target.pathname.slice(1));
  const admin = new URL(url);
  admin.pathname = "/postgres";
  admin.search = "";

  const client = new pg.Client({ connectionString: admin.toString() });
  try {
    await client.connect();
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (exists.rowCount === 0) {
      await client.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
      console.log(`[integration] created database ${dbName}`);
    }
  } catch (e) {
    console.warn(`[integration] could not verify/create ${dbName} (${e instanceof Error ? e.message : e}); assuming it exists.`);
  } finally {
    await client.end().catch(() => undefined);
  }

  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
}
