/**
 * `npm run setup:env`: creates .env.local from .env.example with freshly generated
 * local secrets (encryption key, session secret). Never overwrites an existing file.
 * You still fill in DATABASE_URL and the Salla values yourself.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const target = ".env.local";
if (existsSync(target)) {
  console.log(`${target} already exists. Nothing changed.`);
  process.exit(0);
}
const example = readFileSync(".env.example", "utf8");
const out = example
  .replace(/^TOKEN_ENCRYPTION_KEYS=.*$/m, `TOKEN_ENCRYPTION_KEYS="k1:${randomBytes(32).toString("base64")}"`)
  .replace(/^TOKEN_ENCRYPTION_ACTIVE_KEY_ID=.*$/m, "TOKEN_ENCRYPTION_ACTIVE_KEY_ID=k1")
  .replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET="${randomBytes(48).toString("base64url")}"`);
writeFileSync(target, out, { encoding: "utf8", flag: "wx" });
console.log(`Created ${target} with generated local secrets. Now edit DATABASE_URL, APP_URL and the SALLA_* values.`);
