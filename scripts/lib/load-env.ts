import { config } from "dotenv";

/** Scripts load env files the same way Next.js does for local dev: .env.local wins over .env. */
config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });
