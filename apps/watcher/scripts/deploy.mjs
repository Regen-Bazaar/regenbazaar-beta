// Deploy the Worker through Cloudflare's API (wrangler needs a newer Node than the Mac has). Reads
// CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID from the environment, never prints them.
//   node scripts/deploy.mjs                      deploy the code, keep every secret and setting as it is
//   MIGRATE=1 node ...                           first deploy only (creates the state store)
//   START_BLOCKS='{"11142220":123}' node ...     also set the one-time replay start (first run only)
// Secrets are set with: node scripts/deploy.mjs secret NAME   (value read from stdin)
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !account) throw new Error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required");
const NAME = "rb-watcher";
const api = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${NAME}`;

async function cf(url, init) {
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init?.headers ?? {}) } });
  const j = await res.json();
  if (!j.success) throw new Error(`Cloudflare ${init?.method ?? "GET"} failed: ${JSON.stringify(j.errors)}`);
  return j.result;
}

if (process.argv[2] === "secret") {
  const name = process.argv[3];
  if (!/^[A-Z0-9_]+$/.test(name ?? "")) throw new Error("secret name");
  const value = readFileSync(0, "utf8").trim();
  if (!value) throw new Error("empty secret");
  await cf(`${api}/secrets`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, text: value, type: "secret_text" }) });
  console.log(`secret ${name} set`);
} else {
  const out = join(mkdtempSync(join(tmpdir(), "rbw-")), "index.js");
  execFileSync(join(root, "node_modules/.bin/esbuild"), [join(root, "src/index.ts"), "--bundle", "--format=esm", "--target=es2022", "--minify-syntax", "--external:cloudflare:workers", `--outfile=${out}`, "--log-level=warning"], { stdio: "inherit" });
  const bindings = [{ type: "durable_object_namespace", name: "STATE_DO", class_name: "StateStore" }];
  if (process.env.START_BLOCKS) bindings.push({ type: "plain_text", name: "START_BLOCKS", text: process.env.START_BLOCKS });
  const metadata = { main_module: "index.js", compatibility_date: "2026-12-01", bindings, keep_bindings: ["secret_text"] };
  // First deploy only (MIGRATE=1): creates the SQLite-backed Durable Object class that holds the state.
  if (process.env.MIGRATE) metadata.migrations = { new_tag: "v1", new_sqlite_classes: ["StateStore"] };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("index.js", new Blob([readFileSync(out)], { type: "application/javascript+module" }), "index.js");
  await cf(api, { method: "PUT", body: form });
  await cf(`${api}/schedules`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify([{ cron: "* * * * *" }]) });
  await cf(`${api}/subdomain`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: true, previews_enabled: false }) });
  console.log("deployed", NAME);
}
