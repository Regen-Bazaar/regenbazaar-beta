// Generation 5 purchase permissions and limits: made out to the buyer, cancelled on a stop, one admin lift opens one
// impact, a shared rate limit on the voucher route, no repeated withdrawal send. In-memory Postgres (PGlite), fake chain.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { generatePrivateKey } from "viem/accounts";
import { zeroAddress } from "viem";

delete process.env.DATABASE_URL;
process.env.PGLITE_DIR = "memory://";
process.env.OPERATOR_PRIVATE_KEY = generatePrivateKey(); // only so the voucher route is "on"; nothing is sent

const { getDb, getDemoOrgId } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { getNetwork } = await import("../src/lib/networks");
const { buyerFromQuery, G5_VOUCHER_LIFE_SECS, tokenIdFromUid } = await import("../src/lib/generation5");
const { cancelVouchers } = await import("../src/lib/voucher-cancel");
const { sharedRateLimit } = await import("../src/lib/rate-limit-db");
const { pendingSendError } = await import("../src/lib/onchain");
const { fileRequest } = await import("../src/lib/withdrawals");
const { editionLimit, limitFactsFor } = await import("../src/lib/edition-limit");
const voucherRoute = await import("../src/app/api/listings/[id]/voucher/route");

const db = await getDb();
const net = { ...getNetwork("celo-sepolia"), primarySaleVersion: 4 as const };
const CREATOR = "0x1111111111111111111111111111111111111111";
const uidOf = (n: number) => ("0x" + n.toString(16).padStart(2, "0").repeat(32)) as `0x${string}`;

beforeEach(async () => {
  await db.execute(sql`delete from withdrawal_requests`);
  await db.execute(sql`delete from action_log`);
  await db.execute(sql`update listings set edition_limit_lifted_by = null`);
  await db.execute(sql`delete from listings`);
  await db.execute(sql`delete from rate_hits`);
});

async function listing(o: { n: number; wallet?: string; proof?: string | null; lifted?: boolean; active?: boolean }) {
  const [s] = await db
    .insert(schema.impactSubmissions)
    .values({ orgId: await getDemoOrgId(db), title: "G5", description: "x", status: "tokenized", ivValue: "100", proofLevel: o.proof ?? null, methodologyVersion: "v0.2" })
    .returning();
  const [l] = await db
    .insert(schema.listings)
    .values({
      submissionId: s.id, chainId: net.chain.id, tokenId: tokenIdFromUid(uidOf(o.n)), totalIvWei: "1", maxEditions: 100, pricePerEdition: "10000000", currency: zeroAddress,
      beneficiary: o.wallet ?? CREATOR, easUid: uidOf(o.n), metadataUri: "ipfs://x", contractGeneration: 5, active: o.active ?? true,
      editionLimitLiftedAt: o.lifted ? new Date() : null,
    })
    .returning();
  return l;
}

test("the permission is made out to a real wallet: no address, the zero address or text is refused", () => {
  assert.equal(buyerFromQuery("0x2222222222222222222222222222222222222222"), "0x2222222222222222222222222222222222222222");
  for (const bad of [null, "", "0x0000000000000000000000000000000000000000", "0x12", "buyer", "0x222222222222222222222222222222222222222g"]) assert.equal(buyerFromQuery(bad), null, String(bad));
  assert.equal(G5_VOUCHER_LIFE_SECS, 600);
});

test("a stop cancels signed permissions on generation 5 only, and a failed cancel is reported, not thrown", async () => {
  const bumps: bigint[] = [];
  const chain = { bump: async (_n: unknown, id: bigint) => (bumps.push(id), ("0x" + "c".repeat(64)) as `0x${string}`) };
  const g5 = await cancelVouchers(net as never, tokenIdFromUid(uidOf(3)), chain as never);
  assert.equal(g5.cancelled, true);
  assert.equal(bumps[0], BigInt(uidOf(3)), "the whole 78-digit token number reaches the chain call");
  const old = await cancelVouchers(getNetwork("arbitrum-sepolia"), "5", chain as never);
  assert.deepEqual(old, { cancelled: false, skipped: true });
  assert.equal(bumps.length, 1);
  const failing = await cancelVouchers(net as never, "7", { bump: async () => { throw new Error("node down"); } } as never);
  assert.equal(failing.cancelled, false);
  assert.ok("error" in failing && /node down/.test(failing.error));
});

test("a withdrawal request cancels signed permissions once, when it is what stopped the sale", async () => {
  const resolve = (id: number) => (id === net.chain.id ? net : undefined);
  const validator = { userId: null, wallet: "0x00000000000000000000000000000000000000a1", name: "V", role: "validator" as const, via: "session" as const };
  const seen: string[] = [];
  const cancel = async (_n: unknown, id: string) => void seen.push(id);
  const on = await listing({ n: 4 });
  assert.equal((await fileRequest(db, validator, { listingId: on.id, reason: "photos are from another project" }, resolve, cancel as never)).status, 201);
  assert.deepEqual(seen, [on.tokenId]);
  const already = await listing({ n: 5, active: false });
  assert.equal((await fileRequest(db, validator, { listingId: already.id, reason: "photos are from another project" }, resolve, cancel as never)).status, 201);
  assert.equal(seen.length, 1, "a sale that was already stopped has nothing new to cancel");
});

test("one admin lift opens that impact only, never the creator's other impacts", async () => {
  const lifted = await listing({ n: 8, lifted: true });
  const other = await listing({ n: 9 });
  const now = new Date();
  assert.equal(editionLimit(await limitFactsFor(db, lifted.id, now)).limited, false, "the lifted impact is open");
  const facts = await limitFactsFor(db, other.id, now);
  assert.equal(facts.creatorIsNew, true, "the other impact still counts the creator as new");
  assert.equal(editionLimit(facts).limited, true);
  assert.equal(editionLimit(facts).cap, 25);
});

test("the shared rate limit counts in the database: window, key and limit", async () => {
  const t = 1_800_000_000_000;
  assert.equal(await sharedRateLimit(db, "voucher:1.1.1.1", 2, 60_000, t), true);
  assert.equal(await sharedRateLimit(db, "voucher:1.1.1.1", 2, 60_000, t + 1000), true);
  assert.equal(await sharedRateLimit(db, "voucher:1.1.1.1", 2, 60_000, t + 2000), false, "third call in the window");
  assert.equal(await sharedRateLimit(db, "voucher:2.2.2.2", 2, 60_000, t + 2000), true, "another address has its own count");
  assert.equal(await sharedRateLimit(db, "voucher:1.1.1.1", 2, 60_000, t + 120_000), true, "a new window starts at zero");
});

test("the voucher route stops a flood from one address", async () => {
  const call = () => voucherRoute.GET(new Request("https://app.regenbazaar.com/api/listings/00000000-0000-4000-8000-000000000000/voucher", { headers: { "x-real-ip": "10.7.7.7" } }), { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000000" }) });
  let last = 0;
  for (let i = 0; i < 31; i++) last = (await call()).status;
  assert.equal(last, 429);
});

test("a withdrawal is not sent while an earlier transaction of the key is still waiting", () => {
  assert.equal(pendingSendError(5, 5), null);
  assert.match(pendingSendError(5, 6) ?? "", /still waiting/);
});

