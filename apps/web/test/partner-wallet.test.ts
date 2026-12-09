// Changing a partner's payout wallet (partner programme step 9). Real route handlers on an in-memory Postgres (PGlite).
// The owner signs, the new wallet proves control as at acceptance, an admin confirms, the change starts 48 hours after
// the ask, and only impacts approved after it use it: the wallet written into an existing impact never changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;
delete process.env.VALIDATOR_AUTH; // shared access code: an admin answer carries no wallet signature
process.env.ADMIN_TOKEN = "shared-code-for-tests-0123456789";

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";
const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { issueNonce } = await import("../src/lib/validator-auth");
const { createCreatorSession } = await import("../src/lib/creator-auth");
const { walletStatement } = await import("../src/lib/partner-terms");
const { walletChangeStatement, stopAskText } = await import("../src/lib/partner-wallet-text");
const { probe } = await import("../src/lib/partner-safe");
const { payoutFor, settleWallets, partnerWalletSet } = await import("../src/lib/partner-wallet");
const { creatorIsPartner } = await import("../src/lib/partner-claim");
const { loadCabinet } = await import("../src/lib/partner-cabinet");
const walletRoute = await import("../src/app/api/partner/[id]/wallet/route");
const adminRoute = await import("../src/app/api/partners/[id]/wallet/route");
const stateRoute = await import("../src/app/api/partners/[id]/route");

const db = await getDb();
const fresh = () => privateKeyToAccount(generatePrivateKey());
const lc = (a: string) => a.toLowerCase();
const CHAIN = 421614;

const SAFE = "0x00000000000000000000000000000000005afe01";
let safeOwners: string[] = [];
let silent = false;
probe.current = {
  hasCode: async (_net, address) => {
    if (silent) throw new Error("no answer");
    return lc(address) === SAFE;
  },
  owners: async () => safeOwners,
};

let ip = 0;
function req(url: string, o: { method?: string; cookie?: string; body?: unknown; admin?: boolean } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.18.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if (o.admin) headers["x-admin-token"] = process.env.ADMIN_TOKEN!;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

async function siwe(account: ReturnType<typeof fresh>, statement: string) {
  const now = new Date();
  const message = createSiweMessage({ address: account.address, chainId: CHAIN, domain: HOST, nonce: await issueNonce(), uri: ORIGIN, version: "1", statement, issuedAt: now, expirationTime: new Date(now.getTime() + 300_000) });
  return { message, signature: await account.signMessage({ message }) };
}

let n = 0;
async function partner() {
  n += 1;
  const [p] = await db.insert(schema.partners).values({ name: `Wallet network ${n}`, slug: `wallet-${n}`, payoutAddress: lc(fresh().address), feeBps: 250, public: true }).returning();
  return p;
}
async function person(partnerId: string, role: "owner" | "member", name: string) {
  const account = fresh();
  await db.insert(schema.partnerMembers).values({ partnerId, wallet: lc(account.address), role, name });
  return { account, wallet: lc(account.address), cookie: `rb_creator=${await createCreatorSession(db, account.address)}` };
}
type Person = Awaited<ReturnType<typeof person>>;

type Ask = { kind?: "same" | "other" | "safe"; to?: string | ReturnType<typeof fresh>; network?: string; statementTo?: string; proofBy?: ReturnType<typeof fresh>; noProof?: boolean; unsigned?: boolean };
async function ask(p: { id: string; payoutAddress: string }, who: Person, o: Ask = {}) {
  const kind = o.kind ?? "same";
  const other = typeof o.to === "object" ? o.to : undefined;
  const payoutAddress = kind === "same" ? who.wallet : typeof o.to === "string" ? o.to : lc(other!.address);
  const network = o.network ?? "all";
  const statement = walletChangeStatement({ partnerId: p.id, from: p.payoutAddress, to: o.statementTo ?? payoutAddress, network });
  const signer = o.proofBy ?? other;
  const body = {
    action: "request",
    network: o.network,
    walletKind: kind,
    payoutAddress,
    signed: o.unsigned ? undefined : await siwe(who.account, statement),
    walletProof: kind === "other" && signer && !o.noProof ? await siwe(signer, walletStatement(p.id)) : undefined,
  };
  return walletRoute.POST(req(`/api/partner/${p.id}/wallet`, { method: "POST", cookie: who.cookie, body }), params(p.id));
}
const answer = (pid: string, requestId: string, body: Record<string, unknown>) => adminRoute.POST(req(`/api/partners/${pid}/wallet`, { method: "POST", admin: true, body: { requestId, ...body } }), params(pid));
const rows = async (pid: string) => db.select().from(schema.partnerWallets).where(eq(schema.partnerWallets.partnerId, pid));
const row = async (id: string) => (await db.select().from(schema.partners).where(eq(schema.partners.id, id)))[0];
const HOURS = 3_600_000;

test("an owner asks with the same wallet: it waits, nothing changes, one line in the log, one open ask", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const duc = await person(p.id, "owner", "Duc Vo");
  assert.equal((await ask(p, lan)).status, 200);
  const [r] = await rows(p.id);
  assert.deepEqual([r.status, r.address, r.kind, r.network, r.askedByName], ["pending", lan.wallet, "same", "all", "Lan Pham"]);
  assert.equal((await row(p.id)).payoutAddress, p.payoutAddress);
  assert.equal((await db.select().from(schema.actionLog)).filter((l) => l.action === "partner_wallet_request" && l.objectId === p.id).length, 1);
  assert.equal((await ask(p, duc, { kind: "other", to: fresh() })).status, 409); // one ask at a time
  const cab = await loadCabinet(db, p.id);
  assert.equal(cab?.payout.pending.length, 1);
  assert.equal(cab?.payout.current, p.payoutAddress);
});

test("refusals: not a member, a member who is not an owner, no signature, a signature over another wallet or old wallet, the same wallet", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const mem = await person(p.id, "member", "Duc Vo");
  const stranger = await person((await partner()).id, "owner", "Other");
  assert.equal((await ask(p, stranger)).status, 404);
  assert.equal((await ask(p, mem)).status, 403);
  assert.equal((await ask(p, lan, { unsigned: true })).status, 401);
  assert.equal((await ask(p, lan, { statementTo: lc(fresh().address) })).status, 401);
  assert.equal((await ask({ ...p, payoutAddress: lc(fresh().address) }, lan)).status, 401); // signed for another "from"
  const same = await person(p.id, "owner", "Same");
  await db.update(schema.partners).set({ payoutAddress: same.wallet }).where(eq(schema.partners.id, p.id));
  assert.equal((await ask({ ...p, payoutAddress: same.wallet }, same)).status, 422); // already the payout wallet
  assert.equal((await rows(p.id)).length, 0);
});

test("another wallet must sign that it is the partner's; a Safe must exist and have the owner among its owners", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const target = fresh();
  assert.equal((await ask(p, lan, { kind: "other", to: target, noProof: true })).status, 401);
  assert.equal((await ask(p, lan, { kind: "other", to: target, proofBy: fresh() })).status, 401);
  safeOwners = [];
  assert.equal((await ask(p, lan, { kind: "safe", to: SAFE })).status, 422);
  safeOwners = [lan.wallet];
  silent = true;
  assert.equal((await ask(p, lan, { kind: "safe", to: SAFE })).status, 503);
  silent = false;
  assert.equal((await ask(p, lan, { kind: "safe", to: lc(fresh().address) })).status, 422); // no contract there
  assert.equal((await rows(p.id)).length, 0);
  assert.equal((await ask(p, lan, { kind: "other", to: target })).status, 200);
});

test("48 hours and a second person: confirmed, it starts 48 hours after the ask; the old wallet stays in every existing impact", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const [org] = await db.insert(schema.organizations).values({ name: "Blue Lane", slug: "blue-lane-w", walletAddress: lc(fresh().address) }).returning();
  const [sub] = await db.insert(schema.impactSubmissions).values({ orgId: org.id, title: "Swim", description: "x", status: "tokenized" }).returning();
  const [listing] = await db
    .insert(schema.listings)
    .values({ submissionId: sub.id, chainId: CHAIN, tokenId: "77", totalIvWei: "1", maxEditions: 10, pricePerEdition: "1", currency: lc(fresh().address), beneficiary: org.walletAddress, easUid: `0x${"ab".repeat(32)}`, metadataUri: "ipfs://x", partnerId: p.id, partnerPayout: p.payoutAddress, contractGeneration: 4 } as typeof schema.listings.$inferInsert)
    .returning();
  const target = fresh();
  assert.equal((await ask(p, lan, { kind: "other", to: target })).status, 200);
  const [r] = await rows(p.id);
  assert.equal((await answer(p.id, r.id, { decision: "decline", reason: "" })).status, 422); // a decline says why

  const t0 = r.createdAt.getTime();
  assert.equal((await answer(p.id, r.id, { decision: "confirm" })).status, 200);
  const [c] = await rows(p.id);
  assert.equal(c.status, "confirmed");
  assert.ok(Math.abs(c.validFrom!.getTime() - (t0 + 48 * HOURS)) < 1000); // 48 hours after the ask, not after the confirmation
  assert.equal((await row(p.id)).payoutAddress, p.payoutAddress); // not yet
  assert.equal(await payoutFor(db, p.id, CHAIN), p.payoutAddress);
  assert.equal((await answer(p.id, r.id, { decision: "confirm" })).status, 409); // answered once

  // 49 hours later: it starts. Impacts approved from now pay the new wallet, the listed one keeps the old.
  await db.update(schema.partnerWallets).set({ createdAt: new Date(t0 - 49 * HOURS), validFrom: new Date(Date.now() - HOURS) }).where(eq(schema.partnerWallets.id, r.id));
  await settleWallets(db, p.id);
  assert.equal((await row(p.id)).payoutAddress, lc(target.address));
  assert.equal(await payoutFor(db, p.id, CHAIN), lc(target.address));
  const [kept] = await db.select().from(schema.listings).where(eq(schema.listings.id, listing.id));
  assert.equal(kept.partnerPayout, p.payoutAddress); // the wallet written into the impact never changes
  const [done] = await rows(p.id);
  assert.deepEqual([done.status, done.previousAddress], ["applied", p.payoutAddress]);
  const cab = await loadCabinet(db, p.id);
  assert.equal(cab?.payout.current, lc(target.address));
  assert.equal(cab?.payout.history[0].address, p.payoutAddress);
  assert.equal(cab?.payout.history[0].impacts, 1);
  // The creator is none of the partner's wallets, old or new.
  const set = await partnerWalletSet(db, p.id);
  assert.ok(set.has(p.payoutAddress) && set.has(lc(target.address)));
  assert.equal(await creatorIsPartner(db, { id: p.id, payoutAddress: lc(target.address) }, p.payoutAddress), "payout");
});

test("an ask confirmed after its 48 hours starts at once; an admin who owns the asking wallet cannot confirm", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  assert.equal((await ask(p, lan)).status, 200);
  const [r] = await rows(p.id);
  await db.update(schema.partnerWallets).set({ createdAt: new Date(Date.now() - 60 * HOURS) }).where(eq(schema.partnerWallets.id, r.id));
  assert.equal((await answer(p.id, r.id, { decision: "confirm" })).status, 200);
  assert.equal((await row(p.id)).payoutAddress, lan.wallet);
  assert.equal((await rows(p.id))[0].status, "applied");
});

test("an admin declines with a reason, also after confirming; the owner cancels; neither starts", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const duc = await person(p.id, "owner", "Duc Vo");
  assert.equal((await ask(p, lan)).status, 200);
  let [r] = await rows(p.id);
  assert.equal((await answer(p.id, r.id, { decision: "decline", reason: "We could not reach Lan by the contact." })).status, 200);
  let cab = await loadCabinet(db, p.id);
  assert.deepEqual([cab?.payout.pending.length, cab?.payout.closed?.status, cab?.payout.closed?.reason], [0, "declined", "We could not reach Lan by the contact."]);
  assert.equal((await answer(p.id, r.id, { decision: "decline", reason: "Again with a reason." })).status, 409);

  assert.equal((await ask(p, duc)).status, 200);
  [r] = (await rows(p.id)).filter((x) => x.status === "pending");
  assert.equal((await answer(p.id, r.id, { decision: "confirm" })).status, 200);
  const cancel = (who: Person) => walletRoute.POST(req(`/api/partner/${p.id}/wallet`, { method: "POST", cookie: who.cookie, body: { action: "cancel", requestId: r.id } }), params(p.id));
  const stranger = await person((await partner()).id, "owner", "Other");
  assert.equal((await cancel(stranger)).status, 404);
  assert.equal((await cancel(lan)).status, 200);
  assert.equal((await cancel(lan)).status, 409);
  cab = await loadCabinet(db, p.id);
  assert.equal(cab?.payout.closed?.status, "cancelled");
  assert.equal((await row(p.id)).payoutAddress, p.payoutAddress);
  assert.equal((await db.select().from(schema.actionLog)).filter((l) => l.action === "partner_wallet_cancel" && l.objectId === p.id).length, 1);
});

test("a wallet per network: its own row decides for that network only", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  assert.equal((await ask(p, lan, { network: "not-a-network" })).status, 422);
  assert.equal((await ask(p, lan, { network: "arbitrum-sepolia" })).status, 200);
  const [r] = await rows(p.id);
  await db.update(schema.partnerWallets).set({ createdAt: new Date(Date.now() - 60 * HOURS) }).where(eq(schema.partnerWallets.id, r.id));
  assert.equal((await answer(p.id, r.id, { decision: "confirm" })).status, 200);
  assert.equal(await payoutFor(db, p.id, CHAIN), lan.wallet); // Arbitrum Sepolia
  assert.equal(await payoutFor(db, p.id, 11142220), p.payoutAddress); // Celo Sepolia keeps the record's wallet
  assert.equal((await row(p.id)).payoutAddress, p.payoutAddress);
});

test("a lost wallet: the owner may ask to stop the sales of the impacts that pay it (signed, once); suspending answers it", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const mem = await person(p.id, "member", "Duc Vo");
  const [org] = await db.insert(schema.organizations).values({ name: "Lost Lane", slug: "lost-lane-w", walletAddress: lc(fresh().address) }).returning();
  const [sub] = await db.insert(schema.impactSubmissions).values({ orgId: org.id, title: "Swim", description: "x", status: "tokenized" }).returning();
  await db.insert(schema.listings).values({ submissionId: sub.id, chainId: CHAIN, tokenId: "78", totalIvWei: "1", maxEditions: 10, pricePerEdition: "1", currency: lc(fresh().address), beneficiary: org.walletAddress, easUid: `0x${"cd".repeat(32)}`, metadataUri: "ipfs://y", partnerId: p.id, partnerPayout: p.payoutAddress, contractGeneration: 4 } as typeof schema.listings.$inferInsert);
  const stop = async (who: Person, o: { signer?: ReturnType<typeof fresh>; nonce?: string } = {}) => {
    const nonce = o.nonce ?? (await issueNonce());
    const text = stopAskText({ partner: p.name, partnerId: p.id, wallet: p.payoutAddress, impacts: 1, nonce });
    const signature = await (o.signer ?? who.account).signMessage({ message: text });
    return walletRoute.POST(req(`/api/partner/${p.id}/wallet`, { method: "POST", cookie: who.cookie, body: { action: "stop_ask", nonce, signature } }), params(p.id));
  };
  assert.equal((await stop(mem)).status, 403);
  assert.equal((await stop(lan, { signer: fresh() })).status, 401);
  assert.equal((await stop(lan)).status, 200);
  assert.equal((await stop(lan)).status, 409);
  const noImpact = walletRoute.POST(req(`/api/partner/${p.id}/wallet`, { method: "POST", cookie: lan.cookie, body: { action: "stop_ask", lostWallet: lc(fresh().address), nonce: "abcdefgh12", signature: `0x${"1".repeat(130)}` } }), params(p.id));
  assert.equal((await noImpact).status, 422); // not one of the partner's wallets
  // a partner whose wallet no impact pays: nothing to stop
  const p2 = await partner();
  const own2 = await person(p2.id, "owner", "Mai Tran");
  const n2 = await issueNonce();
  const sig2 = await own2.account.signMessage({ message: stopAskText({ partner: p2.name, partnerId: p2.id, wallet: p2.payoutAddress, impacts: 0, nonce: n2 }) });
  const none = await walletRoute.POST(req(`/api/partner/${p2.id}/wallet`, { method: "POST", cookie: own2.cookie, body: { action: "stop_ask", nonce: n2, signature: sig2 } }), params(p2.id));
  assert.equal(none.status, 409); // no impact pays this wallet
  assert.equal((await loadCabinet(db, p.id))?.payout.stopAsk?.by, "Lan Pham");
  const sus = await stateRoute.PATCH(req(`/api/partners/${p.id}`, { method: "PATCH", admin: true, body: { move: "suspend", reason: "The payout wallet is lost." } }), params(p.id));
  assert.equal(sus.status, 200);
  assert.equal((await db.select().from(schema.partnerRequests).where(eq(schema.partnerRequests.partnerId, p.id))).filter((r) => r.kind === "stop" && r.status === "open").length, 0);
  assert.match(await errorOf(await stop(lan)), /already stopped/);
});
