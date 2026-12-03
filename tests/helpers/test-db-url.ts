import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Returns TEST_DATABASE_URL, or undefined (integration tests are then skipped).
 * Safety: the database name MUST contain "test", because tests delete every row.
 */
export function getTestDatabaseUrl(): string | undefined {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) return undefined;
  const name = decodeURIComponent(new URL(raw).pathname.replace(/^\//, ""));
  if (!/test/i.test(name)) {
    throw new Error(`Refusing to run integration tests: database "${name}" does not contain "test" in its name.`);
  }
  return raw;
}
