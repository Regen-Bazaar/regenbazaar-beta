// Sending a report needs the payout wallet's signature over the exact report (POST /api/submissions).
// Real route handlers against an in-memory Postgres (PGlite); no server, no network, no AI.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";
process.env.IPFS_API_URL = "http://127.0.0.1:1";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { getNetwork } = await import("../src/lib/networks");
const { SUBMIT_STATEMENT, reportResource } = await import("../src/lib/creator-constants");
const nonceRoute = await import("../src/app/api/creator/nonce/route");
const submissionsRoute = await import("../src/app/api/submissions/route");

const db = await getDb();
const CHAIN = getNetwork(undefined).chain.id;
let ip = 0;
type Account = ReturnType<typeof privateKeyToAccount>;
const fresh = () => privateKeyToAccount(generatePrivateKey());

function req(url: string, o: { method?: string; body?: unknown; origin?: string | null } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.7.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.origin !== null && (o.method ?? "GET") !== "GET") headers.origin = o.origin ?? ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}

beforeEach(async () => {
  await db.execute(sql`delete from auth_nonces`);
});

async function nonce() {
  return ((await (await nonceRoute.POST(req("/api/creator/nonce", { method: "POST" }))).json()) as { nonce: string }).nonce;
}

const reportOf = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    title: "Mangrove planting",
    description: "In March our volunteers planted 300 mangroves on 0.2 hectares and collected 80 kg of waste.",
    orgName: "Green Coast",
    proofLinks: ["https://example.org/report"],
    ...o,
  });

async function signed(a: Account, report: string, o: { chainId?: number; resource?: string; statement?: string; nonce?: string } = {}) {
  const now = new Date();
  const message = createSiweMessage({
    address: a.address,
    chainId: o.chainId ?? CHAIN,
    domain: HOST,
    nonce: o.nonce ?? (await nonce()),
    uri: ORIGIN,
    version: "1",
    statement: o.statement ?? SUBMIT_STATEMENT,
    resources: [o.resource ?? reportResource(report)],
    issuedAt: now,
    expirationTime: new Date(now.getTime() + 300_000),
  });
  return { report, message, signature: await a.signMessage({ message }) };
}
const send = (body: unknown, origin?: string | null) => submissionsRoute.POST(req("/api/submissions", { method: "POST", body, origin }));

test("a signed report is accepted, paid to the signer and keeps its signature", async () => {
  const a = fresh();
  const env = await signed(a, reportOf());
  const res = await send(env);
  assert.equal(res.status, 201, await res.clone().text());
  const { id } = (await res.json()) as { id: string };
  const [s] = await db.select().from(schema.impactSubmissions).where(eq(schema.impactSubmissions.id, id));
  assert.equal(s.submittedBy, a.address.toLowerCase());
  assert.equal(s.submitMessage, env.message);
  assert.equal(s.submitSignature, env.signature);
  const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, s.orgId));
  assert.equal(org.walletAddress.toLowerCase(), a.address.toLowerCase());
});

test("an unsigned report, the old plain form, is refused", async () => {
  const res = await send(JSON.parse(reportOf({ payoutWallet: fresh().address })));
  assert.equal(res.status, 401);
  assert.equal((await send({ report: reportOf() })).status, 401);
});

test("a report changed after signing is refused", async () => {
  const env = await signed(fresh(), reportOf());
  const res = await send({ ...env, report: reportOf({ title: "Something else" }) });
  assert.equal(res.status, 401);
});

test("a payout wallet other than the signer is refused", async () => {
  const victim = fresh();
  const res = await send(await signed(fresh(), reportOf({ payoutWallet: victim.address })));
  assert.equal(res.status, 422);
});

test("someone else's signature (wrong signer for the address) is refused", async () => {
  const a = fresh();
  const env = await signed(a, reportOf());
  const res = await send({ ...env, signature: await fresh().signMessage({ message: env.message }) });
  assert.equal(res.status, 401);
});

test("a signature is used once", async () => {
  const env = await signed(fresh(), reportOf());
  assert.equal((await send(env)).status, 201);
  assert.equal((await send(env)).status, 401);
});

test("a signature for another network, statement or site is refused", async () => {
  assert.equal((await send(await signed(fresh(), reportOf(), { chainId: CHAIN === 1 ? 10 : 1 }))).status, 401);
  assert.equal((await send(await signed(fresh(), reportOf(), { statement: "Sign in to Regen Bazaar as impact creator" }))).status, 401);
  assert.equal((await send(await signed(fresh(), reportOf()), "https://evil.example")).status, 403);
});

test("an unknown nonce is refused and nothing is stored", async () => {
  const before = (await db.select().from(schema.impactSubmissions)).length;
  const res = await send(await signed(fresh(), reportOf(), { nonce: "0123456789abcdef0123456789abcdef" }));
  assert.equal(res.status, 401);
  assert.equal((await db.select().from(schema.impactSubmissions)).length, before);
});

test("the creator name is required", async () => {
  assert.equal((await send(await signed(fresh(), reportOf({ orgName: "" })))).status, 422);
});

test("the public list never shows the signed report text, which holds the exact place", async () => {
  const res = await send(await signed(fresh(), reportOf({ location: { lat: 9.7123, lon: 100.0456 } })));
  assert.equal(res.status, 201);
  const { id } = (await res.json()) as { id: string };
  await db.update(schema.impactSubmissions).set({ status: "verified" }).where(eq(schema.impactSubmissions.id, id));
  const list = (await (await submissionsRoute.GET(req("/api/submissions"))).json()) as Record<string, unknown>[];
  const row = list.find((r) => r.id === id);
  assert.ok(row);
  assert.equal("submitReport" in row, false);
  assert.ok(row.submitSignature);
  assert.ok(!JSON.stringify(list).includes("9.7123"));
});
