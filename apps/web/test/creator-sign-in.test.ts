// Creator sign-in for "My impacts" (next-version 2.6 "Sign-in details") and the creator's own pause.
// Real route handlers against an in-memory Postgres (PGlite); no server, no network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";
process.env.IPFS_API_URL = "http://127.0.0.1:1";

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb, getDemoOrgId } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { requireActor, createSession } = await import("../src/lib/validator-auth");
const { creatorSessionWallet } = await import("../src/lib/creator-auth");
const nonceRoute = await import("../src/app/api/creator/nonce/route");
const signInRoute = await import("../src/app/api/creator/sign-in/route");
const signOutRoute = await import("../src/app/api/creator/sign-out/route");
const meRoute = await import("../src/app/api/creator/me/route");
const salesRoute = await import("../src/app/api/listings/[id]/sales/route");
const myImpactsRoute = await import("../src/app/api/my-impacts/route");

const db = await getDb();
let ip = 0;
type Account = ReturnType<typeof privateKeyToAccount>;

function req(url: string, o: { method?: string; cookie?: string; body?: unknown; origin?: string | null } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.9.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if (o.origin !== null && (o.method ?? "GET") !== "GET") headers.origin = o.origin ?? ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0];

beforeEach(async () => {
  await db.execute(sql`delete from creator_sessions`);
  await db.execute(sql`delete from validator_sessions`);
  await db.execute(sql`delete from auth_nonces`);
  await db.execute(sql`delete from action_log`);
  await db.execute(sql`delete from withdrawal_requests`);
});

async function nonce() {
  return ((await (await nonceRoute.POST(req("/api/creator/nonce", { method: "POST" }))).json()) as { nonce: string }).nonce;
}
async function message(a: Account, o: { statement?: string; domain?: string; nonce?: string; expiresInMs?: number; issuedAt?: Date } = {}) {
  const now = o.issuedAt ?? new Date();
  return createSiweMessage({
    address: a.address,
    chainId: 421614,
    domain: o.domain ?? HOST,
    nonce: o.nonce ?? (await nonce()),
    uri: ORIGIN,
    version: "1",
    statement: o.statement ?? "Sign in to Regen Bazaar as impact creator",
    issuedAt: now,
    expirationTime: new Date(now.getTime() + (o.expiresInMs ?? 300_000)),
  });
}
const post = async (a: Account, m: string, sig?: string) => signInRoute.POST(req("/api/creator/sign-in", { method: "POST", body: { message: m, signature: sig ?? (await a.signMessage({ message: m })) } }));
async function signIn(a: Account) {
  const res = await post(a, await message(a));
  assert.equal(res.status, 200);
  return cookieOf(res);
}
const fresh = () => privateKeyToAccount(generatePrivateKey());

async function listingFor(beneficiary: string, v: Partial<typeof schema.listings.$inferInsert> = {}) {
  const [s] = await db.insert(schema.impactSubmissions).values({ orgId: await getDemoOrgId(db), title: "Beach cleanup", description: "x", status: "tokenized", ivValue: "30" }).returning();
  const [l] = await db
    .insert(schema.listings)
    .values({ submissionId: s.id, chainId: 421614, tokenId: String(Math.floor(Math.random() * 1e9)), totalIvWei: "1", maxEditions: 100, pricePerEdition: "1", currency: "0x0000000000000000000000000000000000000000", beneficiary: beneficiary.toLowerCase(), easUid: `0x${"1".repeat(64)}`, metadataUri: "ipfs://x", ...v })
    .returning();
  return { submissionId: s.id, listingId: l.id };
}
const listing = async (id: string) => (await db.select().from(schema.listings).where(eq(schema.listings.id, id)))[0];
const sales = (id: string, action: unknown, cookie?: string, origin?: string | null) => salesRoute.POST(req(`/api/listings/${id}/sales`, { method: "POST", body: { action }, cookie, origin }), params(id));

// ---- sign-in ----------------------------------------------------------------------------------------------

test("any wallet signs in; the cookie is HttpOnly, SameSite=Strict, Secure; only a fingerprint is stored", async () => {
  const a = fresh();
  const res = await post(a, await message(a));
  assert.equal(res.status, 200);
  const header = res.headers.get("set-cookie") ?? "";
  assert.match(header, /^rb_creator=[0-9a-f]{64};/);
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  assert.match(header, /Secure/);
  const rows = await db.select().from(schema.creatorSessions);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].wallet, a.address.toLowerCase());
  assert.notEqual(rows[0].tokenHash, cookieOf(res).split("=")[1]);
  const me = (await (await meRoute.GET(req("/api/creator/me", { cookie: cookieOf(res) }))).json()) as { wallet: string };
  assert.equal(me.wallet, a.address.toLowerCase());
});

test("a validator sign-in message is refused here (different statement)", async () => {
  const a = fresh();
  assert.equal((await post(a, await message(a, { statement: "Sign in to Regen Bazaar as validator" }))).status, 401);
});

test("a message for another site, a used or unknown number, an expired or changed message are refused", async () => {
  const a = fresh();
  assert.equal((await post(a, await message(a, { domain: "evil.example" }))).status, 401);
  const m = await message(a);
  assert.equal((await post(a, m)).status, 200);
  assert.equal((await post(a, m)).status, 401, "the same one-time number twice");
  assert.equal((await post(a, await message(a, { nonce: "f".repeat(32) }))).status, 401, "a number we never issued");
  assert.equal((await post(a, await message(a, { issuedAt: new Date(Date.now() - 20 * 60_000), expiresInMs: 5 * 60_000 }))).status, 401, "expired");
  const signed = await message(a);
  const sig = await a.signMessage({ message: signed });
  assert.equal((await post(a, signed.replace("Sign in to Regen Bazaar as impact creator", "Sign in to Regen Bazaar as impact creator!"), sig)).status, 401, "changed after signing");
  const b = fresh();
  const forA = await message(a);
  assert.equal((await post(a, forA, await b.signMessage({ message: forA }))).status, 401, "signed by another wallet");
});

test("sign-in from another origin is refused", async () => {
  const a = fresh();
  const m = await message(a);
  const res = await signInRoute.POST(req("/api/creator/sign-in", { method: "POST", body: { message: m, signature: await a.signMessage({ message: m }) }, origin: "https://evil.example" }));
  assert.equal(res.status, 403);
});

test("a creator session never passes a validator check, and a validator session is not a creator session", async () => {
  const a = fresh();
  const cookie = await signIn(a);
  const guard = await requireActor(req("/api/verifications", { method: "POST", cookie }));
  assert.ok("response" in guard && guard.response.status === 401);
  const [u] = await db.insert(schema.users).values({ walletAddress: fresh().address.toLowerCase(), role: "admin", displayName: "A" }).returning();
  const token = await createSession(u.id);
  assert.equal(await creatorSessionWallet(db, req("/api/my-impacts", { cookie: `rb_session=${token}` })), null);
  assert.equal(await creatorSessionWallet(db, req("/api/my-impacts", { cookie: `rb_creator=${token}` })), null);
});

test("sign-out ends the session at once", async () => {
  const a = fresh();
  const cookie = await signIn(a);
  assert.equal((await signOutRoute.POST(req("/api/creator/sign-out", { method: "POST", cookie }))).status, 200);
  assert.equal(await creatorSessionWallet(db, req("/api/my-impacts", { cookie })), null);
});

// ---- private routes ----------------------------------------------------------------------------------------

test("My impacts answers 401 without a creator session", async () => {
  assert.equal((await myImpactsRoute.GET(req("/api/my-impacts"))).status, 401);
});

test("My impacts lists only the impacts paid to the signed-in wallet", async () => {
  const a = fresh();
  const b = fresh();
  const mine = await listingFor(a.address);
  await listingFor(b.address);
  const body = (await (await myImpactsRoute.GET(req("/api/my-impacts", { cookie: await signIn(a) }))).json()) as { impacts: { submissionId: string }[] };
  assert.deepEqual(body.impacts.map((i) => i.submissionId), [mine.submissionId]);
});

// ---- stop sales / resume -------------------------------------------------------------------------------------

test("the payout wallet stops and resumes sales; both are logged", async () => {
  const a = fresh();
  const cookie = await signIn(a);
  const { listingId } = await listingFor(a.address);
  assert.equal((await sales(listingId, "stop", cookie)).status, 200);
  let l = await listing(listingId);
  assert.equal(l.active, false);
  assert.ok(l.pausedByCreatorAt);
  assert.equal((await sales(listingId, "resume", cookie)).status, 200);
  l = await listing(listingId);
  assert.equal(l.active, true);
  assert.equal(l.pausedByCreatorAt, null);
  const log = (await db.select().from(schema.actionLog)).map((r) => [r.action, r.actorWallet, r.objectId]);
  assert.deepEqual(log.sort(), [
    ["creator_resume_sales", a.address.toLowerCase(), listingId],
    ["creator_stop_sales", a.address.toLowerCase(), listingId],
  ]);
});

test("another wallet, no session, or a request from another site cannot stop sales", async () => {
  const a = fresh();
  const { listingId } = await listingFor(a.address);
  assert.equal((await sales(listingId, "stop")).status, 401);
  assert.equal((await sales(listingId, "stop", await signIn(fresh()))).status, 404);
  assert.equal((await sales(listingId, "stop", await signIn(a), "https://evil.example")).status, 401);
  assert.equal((await listing(listingId)).active, true);
});

test("resume is refused on a pause the creator did not make, during an open review, and after withdrawal", async () => {
  const a = fresh();
  const cookie = await signIn(a);
  const admin = await listingFor(a.address, { active: false }); // paused by Regen Bazaar
  assert.equal((await sales(admin.listingId, "resume", cookie)).status, 409);
  assert.equal((await listing(admin.listingId)).active, false);

  const review = await listingFor(a.address);
  await sales(review.listingId, "stop", cookie);
  await db.insert(schema.withdrawalRequests).values({ listingId: review.listingId, reason: "same days sold twice" });
  assert.equal((await sales(review.listingId, "resume", cookie)).status, 409);
  assert.equal((await listing(review.listingId)).active, false);

  const gone = await listingFor(a.address, { active: false, withdrawnAt: new Date(), withdrawnReason: "false claim", pausedByCreatorAt: new Date() });
  assert.equal((await sales(gone.listingId, "resume", cookie)).status, 409);
  assert.equal((await sales(gone.listingId, "stop", cookie)).status, 409);
  assert.equal((await listing(gone.listingId)).active, false);
});

test("a Stop during an open withdrawal request is recorded, and a rejected request then leaves sales stopped", async () => {
  const a = fresh();
  const cookie = await signIn(a);
  const { listingId } = await listingFor(a.address);
  // what filing a request does to a listing that is on sale
  await db.update(schema.listings).set({ active: false, pausedByRequestAt: new Date() }).where(eq(schema.listings.id, listingId));
  const [req1] = await db.insert(schema.withdrawalRequests).values({ listingId, reason: "same days sold twice" }).returning();
  assert.equal((await sales(listingId, "stop", cookie)).status, 200);
  assert.ok((await listing(listingId)).pausedByCreatorAt, "the creator's Stop is kept");
  assert.equal((await sales(listingId, "resume", cookie)).status, 409, "resume stays refused while the request is open");
  const admin = { userId: null, wallet: null, name: "admin", role: "admin" as const, via: "shared" as const };
  const { decideRequest } = await import("../src/lib/withdrawals");
  assert.equal((await decideRequest(db, admin, req1.id, { decision: "reject", note: null }, {} as never)).status, 200);
  const after = await listing(listingId);
  assert.equal(after.active, false);
  assert.equal(after.pausedByRequestAt, null);
  assert.equal((await sales(listingId, "resume", cookie)).status, 200, "after the decision the creator can resume");
  assert.equal((await listing(listingId)).active, true);
});

test("stop sales does not touch price, editions or the payout wallet", async () => {
  const a = fresh();
  const { listingId } = await listingFor(a.address);
  const before = await listing(listingId);
  await sales(listingId, "stop", await signIn(a));
  const after = await listing(listingId);
  assert.deepEqual([after.pricePerEdition, after.maxEditions, after.beneficiary, after.nonce], [before.pricePerEdition, before.maxEditions, before.beneficiary, before.nonce]);
});

test("an unknown action is refused", async () => {
  const a = fresh();
  const { listingId } = await listingFor(a.address);
  assert.equal((await sales(listingId, "delete", await signIn(a))).status, 422);
});

test("a creator session reads the public reason, never team notes, stored page text or AI output", async () => {
  const a = fresh();
  const { submissionId } = await listingFor(a.address);
  await db.insert(schema.verifications).values({ submissionId, decision: "request_info", note: "PUBLIC-REASON add a photo of the scale" });
  await db.insert(schema.reviewNotes).values({ submissionId, body: "SECRET-NOTE between validators" });
  await db.insert(schema.proofPages).values({ submissionId, kind: "proof", url: "https://example.org/p", pageText: "SECRET-PAGE-TEXT stored copy" });
  await db.insert(schema.aiRuns).values({ submissionId, job: "page_facts", provider: "anthropic", model: "m", instructionVersion: "v1", durationMs: 1, ok: true, output: { x: "SECRET-AI-OUTPUT" } });
  await db.update(schema.impactSubmissions).set({ status: "pending_verification", location: { lat: 9.123456, lon: 100.654321 } }).where(eq(schema.impactSubmissions.id, submissionId));
  const text = await (await myImpactsRoute.GET(req("/api/my-impacts", { cookie: await signIn(a) }))).text();
  assert.match(text, /PUBLIC-REASON/);
  for (const secret of ["SECRET-NOTE", "SECRET-PAGE-TEXT", "SECRET-AI-OUTPUT", "9.123456", "100.654321"]) assert.ok(!text.includes(secret), secret);
});

test("when the listing's payout wallet and the organisation wallet differ, the listing's wallet decides", async () => {
  const org = fresh(); // the demo organisation wallet is not this one; the listing pays `payout`
  const payout = fresh();
  const { submissionId } = await listingFor(payout.address);
  const asPayout = (await (await myImpactsRoute.GET(req("/api/my-impacts", { cookie: await signIn(payout) }))).json()) as { impacts: { submissionId: string }[] };
  assert.ok(asPayout.impacts.some((i) => i.submissionId === submissionId));
  const asOther = (await (await myImpactsRoute.GET(req("/api/my-impacts", { cookie: await signIn(org) }))).json()) as { impacts: { submissionId: string }[] };
  assert.ok(!asOther.impacts.some((i) => i.submissionId === submissionId));
});
