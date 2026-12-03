import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Next.js reads .env.local automatically, the Prisma CLI does not.
// Load .env.local first (developer overrides), then .env (shared defaults).
config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // `prisma generate` does not need a database, so an empty URL is allowed here.
    // Commands that do need one (migrate, db, studio) fail with a clear Prisma error.
    url: process.env.DATABASE_URL ?? "",
  },
});
