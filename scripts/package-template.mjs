/**
 * `npm run package:template`: builds salla-app-starter.zip from an explicit allow-list
 * of source files. Secrets, node_modules, build output and caches can never be included,
 * because only listed paths are copied and every file is checked against a deny-list.
 * Uses the `tar` that ships with Windows 10+ / macOS / Linux (bsdtar `-a` => zip).
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { execFileSync } from "node:child_process";

const root = process.cwd();
const stagingRoot = join(root, ".package-staging");
const staging = join(stagingRoot, "salla-app-starter");
const out = join(root, "salla-app-starter.zip");

const INCLUDE = [
  ".env.example",
  ".gitignore",
  ".github",
  "AGENTS.md",
  "README.md",
  "START-HERE.md",
  "docs",
  "eslint.config.mjs",
  "next.config.ts",
  "package.json",
  "package-lock.json",
  "postman",
  "prisma",
  "prisma.config.ts",
  "public",
  "scripts",
  "src",
  "tests",
  "tsconfig.json",
  "vitest.config.mts",
];

const DENY = [
  /(^|[\\/])\.env(?!\.example$)[^\\/]*$/, // .env, .env.local, .env.production ...
  /(^|[\\/])node_modules([\\/]|$)/,
  /(^|[\\/])\.next([\\/]|$)/,
  /(^|[\\/])src[\\/]generated([\\/]|$)/,
  /(^|[\\/])coverage([\\/]|$)/,
  /\.(log|pem|key|dump|backup|tsbuildinfo)$/i,
  /(^|[\\/])\.(vscode|idea|claude|agents|windsurf)([\\/]|$)/,
  /(^|[\\/])next-env\.d\.ts$/,
];

const denied = (p) => DENY.some((re) => re.test(p));

rmSync(stagingRoot, { recursive: true, force: true });
rmSync(out, { force: true });
mkdirSync(staging, { recursive: true });

for (const entry of INCLUDE) {
  const src = join(root, entry);
  if (!existsSync(src)) {
    console.warn(`skip (missing): ${entry}`);
    continue;
  }
  cpSync(src, join(staging, entry), { recursive: true, filter: (s) => !denied(relative(root, s)) });
}

// Final safety net: walk the staging tree and fail on anything that looks secret.
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(relative(staging, p));
  }
};
walk(staging);
const bad = files.filter(denied);
if (bad.length) {
  console.error("Refusing to package, forbidden files present:\n" + bad.join("\n"));
  process.exit(1);
}

// On Windows use the bundled bsdtar explicitly (Git Bash's GNU tar can't write zip and misreads "C:").
const tarBin = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
execFileSync(tarBin, ["-a", "-c", "-f", join("..", "salla-app-starter.zip"), "salla-app-starter"], { stdio: "inherit", cwd: stagingRoot });
rmSync(stagingRoot, { recursive: true, force: true });
console.log(`Created ${out} (${files.length} files)`);
console.log(files.map((f) => f.split(sep).join("/")).sort().join("\n"));
