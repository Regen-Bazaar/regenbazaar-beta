// The creator's claim, the partner's answer and the refusals at approval (partner programme step 6). Real route
// handlers on an in-memory Postgres (PGlite); refusals come before anything is written on-chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { and, eq } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
delete process.env.VALIDATOR_AUTH; // shared access code: no wallet signature on a decision
process.env.ADMIN_TOKEN = "shared-code-for-tests-0123456789";
process.env.OPERATOR_PRIVATE_KEY = `0x${"11".repeat(32)}`; // the partner is looked at only when it would be listed
process.env.IPFS_API_URL = "http://127.0.0.1:1";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { getNetwork } = await import("../src/lib/networks");
const { SUBMIT_STATEMENT, reportResource } = await import("../src/lib/creator-constants");
const { issueNonce } = await import("../src/lib/validator-auth");
const { createCreatorSession } = await import("../src/lib/creator-auth");
const { answerText } = await import("../src/lib/partner-claim-text");
const { claimView, offeredPartners } = await import("../src/lib/partner-claim");
const submissionsRoute = await import("../src/app/api/submissions/route");
const verificationsRoute = await import("../src/app/api/verifications/route");
const answerRoute = await import("../src/app/api/partner/[id]/answer/route");
const falseRoute = await import("../src/app/api/partner/[id]/false-record/route");
const listingPartnerRoute = await import("../src/app/api/listings/[id]/partner/route");

const db = await getDb();
const CHAIN = getNetwork(undefined).chain.id;
type Account = ReturnType<typeof privateKeyToAccount>;
const fresh = () => privateKeyToAccount(generatePrivateKey());
const lc = (a: string) => a.toLowerCase();

let ip = 0;
function req(url: string, o: { method?: string; cookie?: string; body?: unknown; admin?: boolean } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.16.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if (o.admin) headers["x-admin-token"] = process.env.ADMIN_TOKEN!;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

let n = 0;
async function partner(o: Partial<typeof schema.partners.$inferInsert> = {}) {
  n += 1;
  const [p] = await db
    .insert(schema.partners)
    .values({ name: `Swim network ${n}`, slug: `swim-${n}`, payoutAddress: lc(fresh().address), feeBps: 250, public: true, ...o })
    .returning();
  return p;
}
async function member(partnerId: string, name = "Lan Pham") {
  const account = fresh();
  await db.insert(schema.partnerMembers).values({ partnerId, wallet: lc(account.address), role: "owner", name });
  return { account, cookie: `rb_creator=${await createCreatorSession(db, account.address)}` };
}

async function send(creator: Account, claimedPartnerId?: string) {
  const report = JSON.stringify({
    title: "Swimming lessons, Cô Bé's group",
    description: "In November our teachers taught 60 children to swim in 36 lessons.",
    orgName: "Blue Lane",
    proofLinks: ["https://example.org/lessons"],
    claimedPartnerId,
  });
  const now = new Date();
  const message = createSiweMessage({ address: creator.address, chainId: CHAIN, domain: HOST, nonce: await issueNonce(), uri: ORIGIN, version: "1", statement: SUBMIT_STATEMENT, resources: [reportResource(report)], issuedAt: now, expirationTime: new Date(now.getTime() + 300_000) });
  return submissionsRoute.POST(req("/api/submissions", { method: "POST", body: { report, message, signature: await creator.signMessage({ message }) } }));
}
async function sent(creator: Account, claimedPartnerId?: string) {
  const res = await send(creator, claimedPartnerId);
  assert.equal(res.status, 201, await res.clone().text());
  const { id } = (await res.json()) as { id: string };
  const [s] = await db.select().from(schema.impactSubmissions).where(eq(schema.impactSubmissions.id, id));
  return s;
}

async function answer(partnerId: string, who: Awaited<ReturnType<typeof member>>, s: { id: string; title: string }, creator: Account, a: "ours" | "not_ours", o: { reason?: string; signer?: Account; nonce?: string } = {}) {
  const [p] = await db.select().from(schema.partners).where(eq(schema.partners.id, partnerId));
  const nonce = o.nonce ?? (await issueNonce());
  const reason = o.reason ?? "";
  const text = answerText({ answer: a, partner: p.name, title: s.title, reason, submissionId: s.id, creator: creator.address, nonce });
  const signature = await (o.signer ?? who.account).signMessage({ message: text });
  return answerRoute.POST(req(`/api/partner/${partnerId}/answer`, { method: "POST", cookie: who.cookie, body: { submissionId: s.id, answer: a, reason, nonce, signature } }), params(partnerId));
}

const approve = (submissionId: string, partnerId: string) => verificationsRoute.POST(req("/api/verifications", { method: "POST", admin: true, body: { submissionId, decision: "approve", proofLevel: "P1", partnerId } }));
async function refusedApproval(id: string, partnerId: string, message: RegExp) {
  const res = await approve(id, partnerId);
  assert.equal(res.status, 422);
  assert.match(await errorOf(res), message);
  assert.equal((await db.select().from(schema.listings).where(eq(schema.listings.submissionId, id))).length, 0);
  assert.equal((await db.select().from(schema.verifications).where(eq(schema.verifications.submissionId, id))).length, 0);
}

test("only public partners are listed, and `open` only for those that take impacts", async () => {
  const open = await partner();
  const paused = await partner({ status: "closed" });
  await partner({ public: false, name: "TEST hidden" });
  await partner({ status: "invited", active: false });
  const list = await offeredPartners(db);
  assert.deepEqual(list.map((p) => [p.id, p.open]).sort(), [[open.id, true], [paused.id, false]].sort());
});

test("the claim is part of the signed report; one that cannot be named is refused", async () => {
  const p = await partner();
  const creator = fresh();
  const s = await sent(creator, p.id);
  assert.equal(s.claimedPartnerId, p.id);
  assert.match(s.submitReport!, new RegExp(p.id));
  const hidden = await partner({ public: false });
  const paused = await partner({ status: "closed" });
  const decleanup = await partner({ name: "DeCleanup" });
  for (const [id, message] of [
    [hidden.id, /does not take new impacts/],
    [paused.id, /does not take new impacts now/],
    [decleanup.id, /listed on Celo only/], // this report is sent for the default network
    ["not-an-id", /not valid/],
  ] as const) {
    const res = await send(fresh(), id);
    assert.equal(res.status, 422);
    assert.match(await errorOf(res), message);
  }
});

test("approval attaches nobody the creator did not name, and nobody that has not answered or said no", async () => {
  const p = await partner();
  const other = await partner();
  const m = await member(p.id);
  const creator = fresh();
  const unclaimed = await sent(fresh());
  await refusedApproval(unclaimed.id, p.id, /did not name/);
  const s = await sent(creator, p.id);
  await refusedApproval(s.id, other.id, /did not name/);
  await refusedApproval(s.id, p.id, /has not answered yet/);
  assert.equal((await answer(p.id, m, s, creator, "not_ours", { reason: "This teacher left in October." })).status, 200);
  await refusedApproval(s.id, p.id, /not theirs/);
  const view = await claimView(db, s, creator.address);
  assert.equal(view?.answer?.reason, "This teacher left in October.");
});

test("the creator is never the partner: not its payout wallet and not on its team", async () => {
  const byWallet = fresh();
  const p = await partner({ payoutAddress: lc(byWallet.address) });
  await refusedApproval((await sent(byWallet, p.id)).id, p.id, /payout wallet/);
  const q = await partner();
  const insider = await member(q.id);
  await refusedApproval((await sent(insider.account, q.id)).id, q.id, /team/);
});

test("a partner that stopped taking impacts cannot be attached", async () => {
  const p = await partner();
  const m = await member(p.id);
  const creator = fresh();
  const s = await sent(creator, p.id);
  assert.equal((await answer(p.id, m, s, creator, "ours")).status, 200);
  for (const change of [{ status: "closed" }, { status: "suspended", active: false }, { status: "ended" }]) {
    await db.update(schema.partners).set(change).where(eq(schema.partners.id, p.id));
    await refusedApproval(s.id, p.id, /not active/);
  }
});

test("an answer is signed by the member, once, and writes one log line; the latest answer counts", async () => {
  const p = await partner();
  const m = await member(p.id);
  const stranger = await member((await partner()).id);
  const creator = fresh();
  const s = await sent(creator, p.id);
  assert.equal((await answer(p.id, stranger, s, creator, "ours")).status, 404);
  assert.equal((await answer(p.id, m, s, creator, "ours", { signer: stranger.account })).status, 401);
  assert.equal((await answer(p.id, m, s, creator, "not_ours")).status, 422); // a "no" says why
  const nonce = await issueNonce();
  assert.equal((await answer(p.id, m, s, creator, "ours", { nonce })).status, 200);
  assert.equal((await answer(p.id, m, s, creator, "ours", { nonce })).status, 401);
  const rows = await db.select().from(schema.partnerConfirmations).where(eq(schema.partnerConfirmations.submissionId, s.id));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].memberWallet, lc(m.account.address));
  assert.match(rows[0].signedText!, /^This impact came through Swim network/);
  const log = await db.select().from(schema.actionLog).where(and(eq(schema.actionLog.action, "partner_confirm_impact"), eq(schema.actionLog.objectId, s.id)));
  assert.equal(log.length, 1);

  // The creator sends the impact again: the answer to the earlier text no longer counts.
  await db.update(schema.impactSubmissions).set({ submitSignature: `0x${"ab".repeat(65)}` }).where(eq(schema.impactSubmissions.id, s.id));
  await refusedApproval(s.id, p.id, /has not answered yet/);

  await db.update(schema.impactSubmissions).set({ status: "tokenized" }).where(eq(schema.impactSubmissions.id, s.id));
  assert.equal((await answer(p.id, m, s, creator, "ours")).status, 409);
});

test("a false record is a note to the validators; the listing does not change, and no route attaches afterwards", async () => {
  const p = await partner();
  const m = await member(p.id);
  const s = await sent(fresh(), p.id);
  const post = (submissionId: string, text: string) => falseRoute.POST(req(`/api/partner/${p.id}/false-record`, { method: "POST", cookie: m.cookie, body: { submissionId, text } }), params(p.id));
  assert.equal((await post(s.id, "These lessons did not happen.")).status, 404); // not one of this partner's impacts yet
  const [l] = await db
    .insert(schema.listings)
    .values({ submissionId: s.id, chainId: CHAIN, tokenId: "7", totalIvWei: "1", maxEditions: 100, pricePerEdition: "1", currency: "0x" + "0".repeat(40), beneficiary: "0x" + "b".repeat(40), partnerId: p.id, easUid: `0x${"1".repeat(64)}`, metadataUri: "ipfs://test" })
    .returning();
  assert.equal((await post(s.id, "These lessons did not happen.")).status, 200);
  const notes = await db.select().from(schema.reviewNotes).where(eq(schema.reviewNotes.submissionId, s.id));
  assert.match(notes[0].body, /False record.*did not happen/);
  assert.equal((await db.select().from(schema.feedback)).length, 1);
  const [after] = await db.select().from(schema.listings).where(eq(schema.listings.id, l.id));
  assert.deepEqual([after.active, after.partnerId, after.withdrawnAt], [l.active, p.id, null]);
  assert.deepEqual(Object.keys(listingPartnerRoute).filter((k) => ["POST", "PUT", "PATCH"].includes(k)), []);
});

test("a partner that was not read cannot be signed for: nothing is signed that was not shown", async () => {
  const { pickProblem } = await import("../src/lib/partner-pick");
  const id = "00000000-0000-0000-0000-000000000001";
  assert.equal(pickProblem(null, "", CHAIN), null);
  assert.match(pickProblem(null, id, CHAIN)?.title ?? "", /not read yet/);
  assert.match(pickProblem([], id, CHAIN)?.title ?? "", /does not take new impacts/);
});
