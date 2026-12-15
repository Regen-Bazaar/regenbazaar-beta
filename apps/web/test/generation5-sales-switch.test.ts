// The sales switch (closed, team, open) read by the voucher route, its admin route, and the node connections with a
// second provider. In-memory Postgres (PGlite); nothing touches a network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sql } from "drizzle-orm";

delete process.env.DATABASE_URL;
process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";
process.env.ADMIN_TOKEN = "shared-code-for-tests-0123456789";
process.env.OPERATOR_PRIVATE_KEY = generatePrivateKey();

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb, getDemoOrgId } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { getNetwork } = await import("../src/lib/networks");
const { defaultSalesState, salesCheck } = await import("../src/lib/sales-switch");
const { rpcUrls, rpcTransport } = await import("../src/lib/rpc");
const nonceRoute = await import("../src/app/api/auth/nonce/route");
const signInRoute = await import("../src/app/api/auth/sign-in/route");
const switchRoute = await import("../src/app/api/sales-switch/route");
const voucherRoute = await import("../src/app/api/listings/[id]/voucher/route");

const db = await getDb();
let ip = 0;
function req(url: string, o: { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.8.${Math.floor(++ip / 250)}.${ip % 250}`, ...(o.headers ?? {}) };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const arb = getNetwork("arbitrum-sepolia");
const mainnetLike = { chain: { id: 42220, testnet: false } } as never;

beforeEach(async () => {
  await db.execute(sql`delete from network_sales`);
  await db.execute(sql`delete from listings`);
  await db.execute(sql`delete from action_log`);
  await db.execute(sql`delete from validator_sessions`);
  await db.execute(sql`delete from auth_nonces`);
  await db.execute(sql`update verifications set validator_id = null`);
  await db.execute(sql`delete from users`);
  await db.execute(sql`delete from rate_hits`);
});

async function addUser(role: "validator" | "admin") {
  const account = privateKeyToAccount(generatePrivateKey());
  const [u] = await db.insert(schema.users).values({ walletAddress: account.address.toLowerCase(), displayName: role, role }).returning();
  return { id: u.id, account };
}
async function signIn(account: ReturnType<typeof privateKeyToAccount>) {
  const nonce = ((await (await nonceRoute.POST(req("/api/auth/nonce", { method: "POST" }))).json()) as { nonce: string }).nonce;
  const now = new Date();
  const message = createSiweMessage({
    address: account.address, chainId: 421614, domain: HOST, nonce, uri: ORIGIN, version: "1",
    statement: "Sign in to Regen Bazaar as validator", issuedAt: now, expirationTime: new Date(now.getTime() + 300_000),
  });
  const res = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: { message, signature: await account.signMessage({ message }) } }));
  assert.equal(res.status, 200);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}
async function listingOn4() {
  const [s] = await db.insert(schema.impactSubmissions).values({ orgId: await getDemoOrgId(db), title: "Cleanup", description: "x", status: "tokenized", ivValue: "100", methodologyVersion: "v0.2" }).returning();
  const [l] = await db
    .insert(schema.listings)
    .values({ submissionId: s.id, chainId: arb.chain.id, tokenId: "1234", totalIvWei: "1", maxEditions: 100, pricePerEdition: "1000000", currency: "0x0000000000000000000000000000000000000000", beneficiary: "0x" + "3".repeat(40), easUid: "0x" + "4".repeat(64), metadataUri: "ipfs://x", contractGeneration: 4 })
    .returning();
  return l;
}
const voucher = (id: string, query = "") => voucherRoute.GET(req(`/api/listings/${id}/voucher${query}`), { params: Promise.resolve({ id }) });

test("a network with no row is open when it is a test network and closed when it is a main network", async () => {
  assert.equal(defaultSalesState(arb), "open");
  assert.equal(defaultSalesState(mainnetLike), "closed");
  assert.equal((await salesCheck(db, mainnetLike, "0x" + "5".repeat(40), true)).refusal?.status, 403);
  assert.equal((await salesCheck(db, arb, null, true)).refusal, null);
});

test("closed refuses everybody, team admits only team wallets, open admits everybody", async () => {
  const team = await addUser("validator");
  const stranger = "0x" + "9".repeat(40);
  const set = (state: string) => db.insert(schema.networkSales).values({ chainId: arb.chain.id, state }).onConflictDoUpdate({ target: schema.networkSales.chainId, set: { state } });
  await set("closed");
  assert.equal((await salesCheck(db, arb, team.account.address, true)).refusal?.status, 403);
  await set("team");
  assert.equal((await salesCheck(db, arb, null, true)).refusal?.status, 422, "no wallet named");
  assert.equal((await salesCheck(db, arb, stranger, true)).refusal?.status, 403);
  assert.equal((await salesCheck(db, arb, team.account.address, true)).refusal, null);
  assert.equal((await salesCheck(db, arb, team.account.address.toUpperCase().replace("0X", "0x"), true)).refusal, null, "case does not matter");
  assert.equal((await salesCheck(db, arb, team.account.address, false)).refusal?.status, 403, "an old contract cannot name the buyer: team is refused");
  await db.update(schema.users).set({ active: false });
  assert.equal((await salesCheck(db, arb, team.account.address, true)).refusal?.status, 403, "a removed member is no longer team");
  await set("open");
  assert.equal((await salesCheck(db, arb, stranger, true)).refusal, null);
});

test("the voucher route reads the switch before anything is signed or read from the chain", async () => {
  const l = await listingOn4();
  await db.insert(schema.networkSales).values({ chainId: arb.chain.id, state: "closed" });
  const closed = await voucher(l.id);
  assert.equal(closed.status, 403);
  assert.match(((await closed.json()) as { error: string }).error, /not open/);
  await db.update(schema.networkSales).set({ state: "team" });
  assert.equal((await voucher(l.id)).status, 422);
  assert.equal((await voucher(l.id, "?buyer=0x" + "9".repeat(40))).status, 403);
});

test("only an admin signed in with their own wallet changes the switch, with a note, and it is logged", async () => {
  const admin = await addUser("admin");
  const validator = await addUser("validator");
  const body = { chainId: arb.chain.id, state: "team", note: "rehearsal with the team" };
  const post = (cookie: string | undefined, b: unknown, headers?: Record<string, string>) => switchRoute.POST(req("/api/sales-switch", { method: "POST", cookie, body: b, headers }));
  assert.equal((await post(undefined, body)).status, 401);
  assert.equal((await post(await signIn(validator.account), body)).status, 403, "a validator is not an admin");
  const cookie = await signIn(admin.account);
  assert.equal((await post(cookie, { ...body, note: "" })).status, 422);
  assert.equal((await post(cookie, { ...body, state: "everyone" })).status, 422);
  assert.equal((await post(cookie, { ...body, chainId: 1 })).status, 404);
  assert.equal((await post(cookie, body)).status, 200);
  assert.equal((await db.select().from(schema.networkSales))[0].state, "team");
  assert.equal((await db.select().from(schema.actionLog)).filter((r) => r.action === "sales_switch").length, 1);
  const again = (await (await post(cookie, body)).json()) as { unchanged?: boolean };
  assert.equal(again.unchanged, true);
  const list = (await (await switchRoute.GET(req("/api/sales-switch", { cookie }))).json()) as { networks: { chainId: number; state: string }[] };
  assert.equal(list.networks.find((n) => n.chainId === arb.chain.id)?.state, "team");
});

test("node connections: provider, second provider, public node, no repeats; none at all is an error", () => {
  const keep = { a: process.env.RPC_URL_999, b: process.env.RPC_FALLBACK_URL_999 };
  process.env.RPC_URL_999 = "https://one.example";
  process.env.RPC_FALLBACK_URL_999 = " https://two.example ";
  assert.deepEqual(rpcUrls(999, "https://public.example"), ["https://one.example", "https://two.example", "https://public.example"]);
  assert.deepEqual(rpcUrls(999, "https://one.example"), ["https://one.example", "https://two.example"]);
  delete process.env.RPC_URL_999;
  delete process.env.RPC_FALLBACK_URL_999;
  assert.deepEqual(rpcUrls(999), []);
  assert.throws(() => rpcTransport(999), /no network connection/);
  assert.ok(rpcTransport(999, "https://public.example"));
  if (keep.a) process.env.RPC_URL_999 = keep.a;
  if (keep.b) process.env.RPC_FALLBACK_URL_999 = keep.b;
});

test("a connection that answers as another chain is refused, one that answers as the right chain is used", async () => {
  const { custom } = await import("viem");
  const { onChain } = await import("../src/lib/rpc");
  const node = (id: number) => custom({ request: async ({ method }: { method: string }) => (method === "eth_chainId" ? `0x${id.toString(16)}` : "ok") });
  const wrong = onChain(42161, node(1))({ chain: undefined, retryCount: 0 } as never);
  await assert.rejects(() => wrong.request({ method: "eth_getLogs" } as never), /answers as chain 1/);
  const right = onChain(42161, node(42161))({ chain: undefined, retryCount: 0 } as never);
  assert.equal(await right.request({ method: "eth_blockNumber" } as never), "ok");
});
