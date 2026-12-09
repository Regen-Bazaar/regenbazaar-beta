// The partner cabinet (step 4): who may read it, who may add people to it, and that its money is the purchase
// record's. Real route handlers on an in-memory Postgres (PGlite); the chain is made of encoded logs.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, type AbiEvent } from "viem";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { signTeamAction } = await import("./sign-approval");
const { issueNonce } = await import("../src/lib/validator-auth");
const { createCreatorSession } = await import("../src/lib/creator-auth");
const { decodeLogs, RECORD_EVENTS } = await import("../src/lib/purchase-record/events");
const { fillPartnerShares } = await import("../src/lib/purchase-record/sync");
const { RECORDED_CHAINS } = await import("../src/lib/purchase-record/contracts");
const signInRoute = await import("../src/app/api/auth/sign-in/route");
const listRoute = await import("../src/app/api/partner/route");
const cabinetRoute = await import("../src/app/api/partner/[id]/route");
const membersRoute = await import("../src/app/api/partners/[id]/members/route");
const partnersRoute = await import("../src/app/api/partners/route");
const purchasesRoute = await import("../src/app/api/partner/[id]/purchases/route");
const { toCsv, csvCell } = await import("../src/lib/csv");

const db = await getDb();
type Account = ReturnType<typeof privateKeyToAccount>;
const fresh = () => privateKeyToAccount(generatePrivateKey());
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

const chain = RECORDED_CHAINS.find((c) => c.chainId === 421614)!;
const SALE_V2 = chain.contracts.find((c) => c.role === "sale" && c.address === "0xf405669244d45e1c9d65c4af059921dde76493f4")!;
const SALE_V3 = chain.contracts.find((c) => c.role === "sale" && c.generation === 4 && c.address === "0x0abbea7a36eb4d66a264e5908032fd8835a9a34c")!;
const USDC = chain.currencies.find((c) => c.symbol === "USDC")!.address;
const WALLET_A = addr(0xaaaa);
const WALLET_B = addr(0xbbbb);
const BUYER = addr(0xb1);

let ip = 0;
function req(url: string, o: { method?: string; cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.14.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(async () => {
  for (const t of ["action_log", "verifications", "validator_sessions", "creator_sessions", "auth_nonces", "edition_events", "partner_members", "listings", "impact_submissions", "organizations", "partners"]) {
    await db.execute(sql.raw(`delete from ${t}`));
  }
  await db.execute(sql`delete from users`);
});

async function staff(role: "validator" | "admin") {
  const account = fresh();
  await db.insert(schema.users).values({ walletAddress: account.address.toLowerCase(), displayName: role, role });
  const now = new Date();
  const message = createSiweMessage({ address: account.address, chainId: 421614, domain: HOST, nonce: await issueNonce(), uri: ORIGIN, version: "1", statement: "Sign in to Regen Bazaar as validator", issuedAt: now, expirationTime: new Date(now.getTime() + 300_000) });
  const res = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: { message, signature: await account.signMessage({ message }) } }));
  assert.equal(res.status, 200);
  return { account, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}

const signedIn = async (wallet: string) => `rb_creator=${await createCreatorSession(db, wallet)}`;

async function partner(name: string, payoutAddress: string, v: Partial<typeof schema.partners.$inferInsert> = {}) {
  const [p] = await db.insert(schema.partners).values({ name, payoutAddress, feeBps: 250, ...v }).returning();
  return p;
}

async function listing(partnerId: string, payout: string, tokenId: string, title: string, generation: 3 | 4 = 3, v: Partial<typeof schema.listings.$inferInsert> = {}) {
  const [org] = await db.insert(schema.organizations).values({ walletAddress: fresh().address.toLowerCase(), name: `${title} org`, slug: `org-${tokenId}` }).returning();
  const [s] = await db.insert(schema.impactSubmissions).values({ orgId: org.id, title, description: "d", status: "tokenized", proofLevel: "P2", chainId: 421614 }).returning();
  const [l] = await db
    .insert(schema.listings)
    .values({ submissionId: s.id, chainId: 421614, tokenId, totalIvWei: "1", maxEditions: 100, pricePerEdition: "1000000", currency: USDC, beneficiary: addr(0xc1), easUid: hash(9), metadataUri: "ipfs://x", partnerId, partnerPayout: payout, contractGeneration: generation, ...v })
    .returning();
  return l;
}

// ---- chain logs, as the sale contracts emit them
let counter = 0;
const event = (name: string, inputs: number) => RECORD_EVENTS.find((e) => e.name === name && e.inputs.length === inputs) as AbiEvent;
function log(address: string, e: AbiEvent, args: Record<string, unknown>, block: number, tx: string) {
  const topics = encodeEventTopics({ abi: [e], eventName: e.name, args } as never) as string[];
  const plain = e.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(plain as never, plain.map((i) => args[i.name!]) as never);
  return { address, topics, data, blockNumber: block, transactionHash: tx, logIndex: ++counter, blockTime: new Date(Date.UTC(2026, 10, 1) + block * 60_000) };
}
/** A purchase on the v2 sale: PartnerPaid (when there is a partner share), then Sold. */
function buyV2(tokenId: bigint, editions: bigint, total: bigint, block: number, partnerWallet: string | null, share: bigint, tx = hash(++counter)) {
  return [
    ...(partnerWallet ? [log(SALE_V2.address, event("PartnerPaid", 4), { tokenId, partner: partnerWallet, amount: share, currency: USDC }, block, tx)] : []),
    log(SALE_V2.address, event("Sold", 5), { tokenId, buyer: BUYER, amount: editions, total, currency: USDC }, block, tx),
  ];
}
function buyV3(tokenId: bigint, editions: bigint, total: bigint, block: number, partnerWallet: string, share: bigint) {
  const payout = { total, creatorPaid: total - 2n * share, platformPaid: share, partnerPaid: share, beneficiary: addr(0xc1), partner: partnerWallet };
  return [log(SALE_V3.address, event("Sold", 6), { tokenId, payer: BUYER, recipient: BUYER, amount: editions, currency: USDC, payout }, block, hash(++counter))];
}
async function record(logs: ReturnType<typeof log>[]) {
  const rows = decodeLogs(chain, logs).map((e) => ({ ...e, blockTime: e.blockTime! }));
  await db.insert(schema.editionEvents).values(rows);
}

const open = async (id: string, cookie?: string) => {
  const res = await cabinetRoute.GET(req(`/api/partner/${id}`, { cookie }), params(id));
  return { status: res.status, body: await res.json() };
};

async function twoPartners() {
  const a = await partner("Partner A", WALLET_A);
  const b = await partner("Partner B", WALLET_B);
  const alice = fresh().address.toLowerCase();
  const bob = fresh().address.toLowerCase();
  await db.insert(schema.partnerMembers).values([
    { partnerId: a.id, wallet: alice, role: "owner", name: "Alice" },
    { partnerId: b.id, wallet: bob, role: "owner", name: "Bob" },
  ]);
  await listing(a.id, WALLET_A, "11", "Impact of A");
  await listing(a.id, WALLET_A, "12", "Impact of A on revision 4", 4);
  await listing(b.id, WALLET_B, "21", "Impact of B");
  await record([
    ...buyV2(11n, 3n, 3_000_000n, 100, WALLET_A, 75_000n),
    ...buyV3(12n, 2n, 2_000_000n, 40_000, WALLET_A, 50_000n),
    ...buyV2(11n, 1n, 1_000_000n, 50_000, WALLET_A, 25_000n),
    ...buyV2(11n, 5n, 5_000_000n, 60_000, null, 0n), // a purchase that paid no partner
    ...buyV2(11n, 1n, 1_000_000n, 60_001, WALLET_B, 25_000n), // a purchase of A's impact that paid someone else
    ...buyV2(21n, 4n, 4_000_000n, 200, WALLET_B, 100_000n),
  ]);
  return { a, b, alice, bob };
}

test("without a sign-in and for a wallet in no team, every cabinet route gives nothing", async () => {
  const { a, b } = await twoPartners();
  assert.equal((await listRoute.GET(req("/api/partner"))).status, 401);
  assert.equal((await open(a.id)).status, 401);
  const stranger = await signedIn(fresh().address);
  const list = (await (await listRoute.GET(req("/api/partner", { cookie: stranger }))).json()) as { partners: unknown[] };
  assert.deepEqual(list.partners, []);
  for (const id of [a.id, b.id, "00000000-0000-0000-0000-000000000000", "not-an-id"]) {
    const r = await open(id, stranger);
    assert.equal(r.status, 404, id);
    assert.deepEqual(r.body, { error: "not found" });
  }
});

test("a member of partner A reads A and never B", async () => {
  const { a, b, alice } = await twoPartners();
  const cookie = await signedIn(alice);
  const list = (await (await listRoute.GET(req("/api/partner", { cookie }))).json()) as { partners: { partnerId: string }[] };
  assert.deepEqual(list.partners.map((p) => p.partnerId), [a.id]);
  const own = await open(a.id, cookie);
  assert.equal(own.status, 200);
  const text = JSON.stringify(own.body);
  assert.ok(!text.includes("Impact of B") && !text.includes("Bob") && !text.includes(WALLET_B), "nothing of B in A's answer");
  assert.equal((await open(b.id, cookie)).status, 404);
});

test("the partner's totals are the sum of partnerPaid for its wallet and its impacts in the purchase record", async () => {
  const { a, alice } = await twoPartners();
  const { body } = await open(a.id, await signedIn(alice));
  const ids = (await db.select().from(schema.listings).where(eq(schema.listings.partnerId, a.id))).map((l) => String(l.tokenId));
  const rows = await db.select().from(schema.editionEvents);
  const sum = rows.filter((e) => ids.includes(String(e.tokenId)) && e.partnerWallet === WALLET_A).reduce((n, e) => n + BigInt(String(e.partnerPaid)), 0n);
  assert.equal(sum, 150_000n);
  assert.deepEqual(body.sales.totals, [{ symbol: "USDC", amount: "0.1500" }]);
  assert.equal(body.sales.editions, 6);
  assert.deepEqual(body.sales.purchases.map((p: { amount: string }) => p.amount), ["0.0250", "0.0500", "0.0750"]);
  const byImpact = Object.fromEntries(body.impacts.map((i: { title: string; received: { amount: string }[]; sold: number }) => [i.title, [i.received[0]?.amount, i.sold]]));
  assert.deepEqual(byImpact["Impact of A"], ["0.1000", 10]);
  assert.deepEqual(byImpact["Impact of A on revision 4"], ["0.0500", 2]);
});

test("two purchases of one token in one transaction do not share a partner payment", () => {
  const tx = hash(999);
  const rows = decodeLogs(chain, [...buyV2(11n, 1n, 1_000_000n, 10, WALLET_A, 25_000n, tx), ...buyV2(11n, 2n, 2_000_000n, 10, null, 0n, tx)]);
  assert.deepEqual(rows.map((r) => [r.amount, r.partnerWallet, r.partnerPaid]), [["1", WALLET_A, "25000"], ["2", null, "0"]]);
});

test("rows recorded before the record kept the share show no numbers until the job has read them again", async () => {
  const a = await partner("Partner A", WALLET_A);
  const alice = fresh().address.toLowerCase();
  await db.insert(schema.partnerMembers).values({ partnerId: a.id, wallet: alice, role: "owner", name: "Alice" });
  await listing(a.id, WALLET_A, "11", "Impact of A");
  const logs = buyV2(11n, 3n, 3_000_000n, 100, WALLET_A, 75_000n);
  await record(logs);
  await db.update(schema.editionEvents).set({ partnerWallet: null, partnerPaid: null });
  const cookie = await signedIn(alice);
  const before = (await open(a.id, cookie)).body;
  assert.equal(before.sales, null);
  assert.equal(before.impacts[0].received, null);
  assert.equal(before.impacts[0].sold, 3, "the edition count does not wait for the shares");
  const reader = { chainId: async () => 421614, blockNumber: async () => 1_000, blockTime: async () => new Date(), logs: async () => logs };
  assert.equal(await fillPartnerShares(db, chain, reader), 1);
  assert.equal(await fillPartnerShares(db, chain, reader), 0, "nothing left to read");
  assert.deepEqual((await open(a.id, cookie)).body.sales.totals, [{ symbol: "USDC", amount: "0.0750" }]);
});

test("a block that cannot be read does not stop the other blocks from being completed", async () => {
  const logs = [...buyV2(11n, 1n, 1_000_000n, 100, WALLET_A, 25_000n), ...buyV2(11n, 1n, 1_000_000n, 200, WALLET_A, 25_000n), ...buyV2(11n, 1n, 1_000_000n, 300, WALLET_A, 25_000n)];
  await record(logs);
  await db.update(schema.editionEvents).set({ partnerWallet: null, partnerPaid: null });
  const reader = {
    chainId: async () => 421614,
    blockNumber: async () => 1_000,
    blockTime: async () => new Date(),
    logs: async (_: string[], from: number) => {
      if (from === 100) throw new Error("this block is not served");
      return logs.filter((l) => l.blockNumber === from);
    },
  };
  await assert.rejects(fillPartnerShares(db, chain, reader), /not served/);
  const rows = await db.select().from(schema.editionEvents);
  assert.deepEqual(rows.filter((r) => r.partnerPaid !== null).map((r) => r.blockNumber).sort((a, b) => a - b), [200, 300]);
});

test("a person is added only with an admin's signature naming the partner, the wallet and the role, and the line is logged", async () => {
  const a = await partner("Partner A", WALLET_A);
  const adm = await staff("admin");
  const val = await staff("validator");
  const person = fresh().address.toLowerCase();
  const body = { wallet: person, name: "Alice", role: "owner" };
  const action = { action: "partner_member_add" as const, partnerId: a.id, ...body };
  const add = (cookie: string | undefined, signed?: unknown) => membersRoute.POST(req(`/api/partners/${a.id}/members`, { method: "POST", cookie, body: { ...body, signed } }), params(a.id));
  assert.equal((await add(undefined)).status, 401, "nobody signed in");
  assert.ok([401, 403].includes((await add(val.cookie, await signTeamAction(val.account, action))).status), "a validator is not enough");
  assert.equal((await add(adm.cookie)).status, 401, "not signed");
  assert.equal((await add(adm.cookie, await signTeamAction(fresh(), action))).status, 401, "another wallet");
  assert.equal((await add(adm.cookie, await signTeamAction(adm.account, { ...action, role: "member" }))).status, 401, "signed another role");
  assert.equal((await add(adm.cookie, await signTeamAction(adm.account, { ...action, wallet: fresh().address }))).status, 401, "signed another wallet to add");
  assert.equal((await db.select().from(schema.partnerMembers)).length, 0, "nothing added");

  const good = await signTeamAction(adm.account, action);
  assert.equal((await add(adm.cookie, good)).status, 201);
  assert.equal((await add(adm.cookie, await signTeamAction(adm.account, action))).status, 409, "already in the team");
  const lines = (await db.select().from(schema.actionLog)).filter((l) => l.action === "partner_member_add");
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0].signed, { wallet: adm.account.address.toLowerCase(), ...good });
});

test("the first person of a team is an owner, and a partner not yet activated gets nobody", async () => {
  const adm = await staff("admin");
  const add = async (p: { id: string }, role: "owner" | "member") => {
    const body = { wallet: fresh().address.toLowerCase(), name: "Person", role };
    const signed = await signTeamAction(adm.account, { action: "partner_member_add", partnerId: p.id, ...body });
    return (await membersRoute.POST(req(`/api/partners/${p.id}/members`, { method: "POST", cookie: adm.cookie, body: { ...body, signed } }), params(p.id))).status;
  };
  const a = await partner("Partner A", WALLET_A);
  assert.equal(await add(a, "member"), 422);
  assert.equal(await add(a, "owner"), 201);
  assert.equal(await add(a, "member"), 201);
  assert.equal(await add(await partner("Invited", WALLET_B, { status: "invited" }), "owner"), 409);
});

test("a removed person loses the cabinet on the very next request", async () => {
  const { a, alice } = await twoPartners();
  const adm = await staff("admin");
  const cookie = await signedIn(alice);
  assert.equal((await open(a.id, cookie)).status, 200);
  const remove = (signed?: unknown) => membersRoute.DELETE(req(`/api/partners/${a.id}/members`, { method: "DELETE", cookie: adm.cookie, body: { wallet: alice, signed } }), params(a.id));
  assert.equal((await remove()).status, 401);
  const signedRemove = await signTeamAction(adm.account, { action: "partner_member_remove", partnerId: a.id, wallet: alice });
  // Alice is the only owner: she stays until another owner exists.
  assert.equal((await remove(signedRemove)).status, 409);
  await db.insert(schema.partnerMembers).values({ partnerId: a.id, wallet: fresh().address.toLowerCase(), role: "owner", name: "Second owner" });
  assert.equal((await remove(await signTeamAction(adm.account, { action: "partner_member_remove", partnerId: a.id, wallet: alice }))).status, 200);
  assert.equal((await open(a.id, cookie)).status, 404);
  assert.deepEqual(((await (await listRoute.GET(req("/api/partner", { cookie }))).json()) as { partners: unknown[] }).partners, []);
  assert.equal((await db.select().from(schema.actionLog)).filter((l) => l.action === "partner_member_remove").length, 1);
});

test("the admin's partner list carries the teams; a validator's does not", async () => {
  const { a } = await twoPartners();
  const adm = await staff("admin");
  const val = await staff("validator");
  const read = async (cookie: string) => (await (await partnersRoute.GET(req("/api/partners", { cookie }))).json()) as { id: string; members?: unknown[] }[];
  assert.equal((await read(adm.cookie)).find((p) => p.id === a.id)?.members?.length, 1);
  assert.equal((await read(val.cookie)).find((p) => p.id === a.id)?.members, undefined);
});

test("every coin has the same month rows, and a stopped partner is told the day, also when an answer is refused", async () => {
  const { a, alice } = await twoPartners();
  const celo = chain.currencies.find((c) => c.address !== USDC)!;
  const [first] = await db.select().from(schema.editionEvents).where(eq(schema.editionEvents.tokenId, "11")).limit(1);
  await db.insert(schema.editionEvents).values({ ...first, id: undefined, txHash: hash(4242), logIndex: 4242, currency: celo.address, blockTime: new Date(Date.UTC(2026, 11, 3)) });
  await db.update(schema.partners).set({ active: false, status: "suspended", stateAt: new Date(Date.UTC(2026, 11, 7)) }).where(eq(schema.partners.id, a.id));
  const cookie = await signedIn(alice);
  const { body } = await open(a.id, cookie);
  const rows = body.sales.months.map((c: { months: { month: string; amount: string }[] }) => c.months.map((m) => m.month));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], rows[1]);
  assert.ok(body.sales.months.some((c: { months: { amount: string }[] }) => c.months.some((m) => m.amount === "0")));
  assert.equal(body.partner.stoppedAt, "2026-12-07T00:00:00.000Z");
  assert.equal(body.impacts[0].why, "Regen Bazaar stopped your sales on 7 Dec");

  const [org] = await db.select().from(schema.organizations).limit(1);
  const [s] = await db.insert(schema.impactSubmissions).values({ orgId: org.id, title: "Claimed", description: "d", status: "rejected", claimedPartnerId: a.id, context: { periodStart: "2026-11-02", periodEnd: "2026-11-28" } }).returning();
  await db.insert(schema.verifications).values({ submissionId: s.id, decision: "reject", note: "Same work as an impact from October" });
  const [claim] = (await open(a.id, cookie)).body.claims;
  assert.deepEqual([claim.state, claim.why, claim.period], ["rejected", "Same work as an impact from October", "2 to 28 Nov 2026"]);

  // The cabinet shows its own note for this refusal: it recognises it by these words.
  const { answerImpact } = await import("../src/lib/partner-answer");
  const refused = await answerImpact(db, a.id, alice, { submissionId: s.id, answer: "ours", nonce: "abcdefgh12345678", signature: `0x${"1".repeat(130)}` });
  assert.deepEqual(refused, { status: 409, body: { error: "answers are closed while the partnership is stopped or ended" } });
});


// ---- step 11: the sales table and the withdrawn counter
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cell += '"', i++);
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") (row.push(cell), (cell = ""));
    else if (c === "\r" && text[i + 1] === "\n") (row.push(cell), out.push(row), (row = []), (cell = ""), i++);
    else cell += c;
  }
  if (cell || row.length) (row.push(cell), out.push(row));
  return out;
}
const csvOf = async (id: string, cookie?: string) => purchasesRoute.GET(req(`/api/partner/${id}/purchases`, { cookie }), params(id));

test("the csv writer quotes every cell and neutralises formulas, commas, quotes, apostrophes and newlines", () => {
  assert.equal(csvCell("=1+1"), `"'=1+1"`);
  assert.equal(csvCell("+1"), `"'+1"`);
  assert.equal(csvCell("-1"), `"'-1"`);
  assert.equal(csvCell("@SUM(A1)"), `"'@SUM(A1)"`);
  assert.equal(csvCell("  =cmd"), `"'  =cmd"`);
  assert.equal(csvCell('a "b", c\nd\'s'), `"a ""b"", c\nd's"`);
  assert.equal(csvCell(null), '""');
  assert.equal(toCsv([["a", 1]]), '"a","1"');
});

test("only a member gets the sales file; others get the cabinet's refusals", async () => {
  const { a, b, alice, bob } = await twoPartners();
  assert.equal((await csvOf(a.id)).status, 401);
  assert.equal((await csvOf(a.id, await signedIn(bob))).status, 404);
  assert.equal((await csvOf(b.id, await signedIn(alice))).status, 404);
  assert.equal((await csvOf("00000000-0000-0000-0000-000000000000", await signedIn(alice))).status, 404);
  const ok = await csvOf(a.id, await signedIn(alice));
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(ok.headers.get("content-disposition") ?? "", /attachment; filename="regen-bazaar-purchases-/);
});

test("the sales file has one row per purchase and survives hostile titles", async () => {
  const a = await partner("Partner A", WALLET_A);
  const alice = fresh().address.toLowerCase();
  await db.insert(schema.partnerMembers).values({ partnerId: a.id, wallet: alice, role: "owner", name: "Alice" });
  const nasty = '=HYPERLINK("http://x"),"quoted", it\'s\nnew line';
  await listing(a.id, WALLET_A, "11", nasty);
  await listing(a.id, WALLET_A, "12", "+cmd|calc");
  await record([...buyV2(11n, 3n, 3_000_000n, 100, WALLET_A, 75_000n), ...buyV2(12n, 1n, 1_000_000n, 200, WALLET_A, 25_000n)]);
  const res = await csvOf(a.id, await signedIn(alice));
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]); // BOM, so a spreadsheet reads UTF-8
  const rows = parseCsv(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes).slice(1));
  assert.deepEqual(rows[0], ["Date (UTC)", "Impact", "Editions", "Received", "Coin", "Wallet", "Transaction"]);
  assert.equal(rows.length, 3);
  const titles = rows.slice(1).map((r) => r[1]).sort();
  assert.deepEqual(titles, [`'${nasty}`, "'+cmd|calc"].sort());
  for (const r of rows.slice(1)) assert.equal(r.length, 7);
  assert.deepEqual(rows.slice(1).map((r) => r[3]).sort(), ["0.0250", "0.0750"]);
});

test("no file when the purchase record cannot be read in full", async () => {
  const { a, alice } = await twoPartners();
  await db.update(schema.editionEvents).set({ partnerWallet: null, partnerPaid: null });
  assert.equal((await csvOf(a.id, await signedIn(alice))).status, 503);
});

test("withdrawn impacts are counted per partner, with the reason, in the cabinet and in the admin list", async () => {
  const { a, b, alice } = await twoPartners();
  const [l] = await db.select().from(schema.listings).where(eq(schema.listings.tokenId, "11"));
  await db.update(schema.listings).set({ withdrawnAt: new Date(Date.UTC(2026, 11, 8)), withdrawnReason: "The lesson dates were false", active: false }).where(eq(schema.listings.id, l.id));
  const { body } = await open(a.id, await signedIn(alice));
  assert.equal(body.withdrawn, 1);
  assert.equal(body.impacts.find((i: { status: string }) => i.status === "withdrawn").why, "The lesson dates were false");
  const { cookie: admin } = await staff("admin");
  const res = await partnersRoute.GET(req("/api/partners", { cookie: admin }));
  const list = (await res.json()) as { id: string; withdrawn: { title: string; reason: string }[] }[];
  assert.equal(list.find((p) => p.id === a.id)!.withdrawn.length, 1);
  assert.equal(list.find((p) => p.id === a.id)!.withdrawn[0].reason, "The lesson dates were false");
  assert.equal(list.find((p) => p.id === b.id)!.withdrawn.length, 0);
  assert.equal((await open(b.id, await signedIn((await db.select().from(schema.partnerMembers).where(eq(schema.partnerMembers.partnerId, b.id)))[0].wallet))).body.withdrawn, 0);
});
