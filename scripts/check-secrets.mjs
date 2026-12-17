// Never print matched text. Run from the repository root before sharing a build.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

const local = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};
const needles = new Set();
for (const env of [local, process.env]) {
  for (const [name, value] of Object.entries(env)) {
    if (
      !/^(TRIPPY_PROXY_SECRET|TURNSTILE_SECRET_KEY|OPENROUTER_API_KEY|SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY|POSTHOG_PROJECT_KEY|SUPABASE_ACCESS_TOKEN|DATABASE_URL)$/.test(
        name,
      ) ||
      !value ||
      value.length < 12
    )
      continue;
    needles.add(value);
    needles.add(Buffer.from(value).toString("base64").replace(/=+$/, ""));
    needles.add(encodeURIComponent(value));
  }
}
const signatures = [
  /(?:sb_secret_|sk-or-v1-|sk-proj-|phx_|ghp_|github_pat_|sbp_|xox[baprs]-)[a-zA-Z0-9_-]{14,}/,
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{12,}\.[a-zA-Z0-9_-]{22,}/,
  /(?:postgres(?:ql)?|redis|https?):\/\/[^/ @:\s]{1,80}:[^/\s@]{6,}@/i,
];
const skip = new Set([
  ".git",
  "node_modules",
  ".vercel",
  "supabase/.temp",
  "supabase/.branches",
]);
let count = 0;
function scan(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (
      skip.has(path) ||
      item.name === "node_modules" ||
      (/^\.env(?:\.|$)/.test(item.name) && item.name !== ".env.example") ||
      /\.sqlite(?:-wal|-shm)?$/.test(path)
    )
      continue;
    if (item.isDirectory()) {
      scan(path);
      continue;
    }
    if (!item.isFile()) continue;
    const content = readFileSync(path, "utf8");
    count++;
    if (
      signatures.some((re) => re.test(content)) ||
      [...needles].some((s) => content.includes(s))
    ) {
      console.error("Potential credential in", path);
      process.exitCode = 1;
    }
  }
}
scan(".");
console.log("Secret check scanned", count, "files.");
