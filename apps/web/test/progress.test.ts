// Levels, badges and streaks read from the purchase record (gamification v1), on PGlite with a fake chain.
// The record is filled by the real job, as in purchase-record.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, type AbiEvent } from "viem";
import { eq } from "drizzle-orm";
import { createTestDb } from "@rb/db/testing";
import * as schema from "@rb/db/schema";
import type { DB } from "@rb/db";
import { RECORDED_CHAINS, type RecordedChain } from "../src/lib/purchase-record/contracts";
import { RECORD_EVENTS, type RawLog } from "../src/lib/purchase-record/events";
import { syncChain, type ChainReader } from "../src/lib/purchase-record/sync";
import { buyerProgress, creatorProgress } from "../src/lib/purchase-record/progress";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const ZERO = addr(0);
const TOKEN = "0x6f2c6f81ddd35199d2e015710c61cc6d8b5de9da"; // the real tRWI contracts of Arbitrum Sepolia, so listings resolve
const SALE1 = addr(0xa2);
const SALE2 = addr(0xa3);
const TOKEN4 = "0xa46c092d014d8fc79712f566f5b96bdfa3af53a5";
const SALE3 = addr(0xa5);
const STRANGER = addr(0xdead);
const ALICE = addr(0xb1);
const BOB = addr(0xb2);
const CREATOR = addr(0xc1);
const TUSDG = "0x738b0c655e050320764ea1a7191bea226b053410";

// Arbitrum Sepolia's id, so explorer links and the tUSDG coin resolve; the sale contracts and blocks are made up.
const CHAIN: RecordedChain = {
  chainId: 421614,
  maxRange: 5_000,
  confirmations: 2,
  contracts: [
    { address: TOKEN as `0x${string}`, role: "token", token: TOKEN as `0x${string}`, generation: 3, startBlock: 1_000 },
    { address: SALE1 as `0x${string}`, role: "sale", token: TOKEN as `0x${string}`, generation: 3, startBlock: 1_000 },
    { address: SALE2 as `0x${string}`, role: "sale", token: TOKEN as `0x${string}`, generation: 3, startBlock: 4_000 },
    { address: TOKEN4 as `0x${string}`, role: "token", token: TOKEN4 as `0x${string}`, generation: 4, startBlock: 9_000 },
    { address: SALE3 as `0x${string}`, role: "sale", token: TOKEN4 as `0x${string}`, generation: 4, startBlock: 9_000 },
  ],
  currencies: RECORDED_CHAINS[0].currencies,
};

const event = (name: string, inputCount: number) => RECORD_EVENTS.find((e) => e.name === name && e.inputs.length === inputCount) as AbiEvent;
let logCounter = 0;
function log(address: string, e: AbiEvent, args: Record<string, unknown>, block: number, tx = hash(++logCounter)): RawLog {
  const topics = encodeEventTopics({ abi: [e], eventName: e.name, args } as never) as string[];
  const plain = e.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(plain as never, plain.map((i) => args[i.name!]) as never);
  return { address, topics, data, blockNumber: block, transactionHash: tx, logIndex: ++logCounter };
}
const transfer = (token: string, from: string, to: string, id: bigint, value: bigint, block: number, tx?: string) =>
  log(token, event("TransferSingle", 5), { operator: from === ZERO ? SALE2 : from, from, to, id, value }, block, tx);
const soldV2 = (saleAddr: string, buyer: string, tokenId: bigint, amount: bigint, total: bigint, block: number, tx?: string) =>
  log(saleAddr, event("Sold", 5), { tokenId, buyer, amount, total, currency: TUSDG }, block, tx);
const retired = (holder: string, tokenId: bigint, amount: bigint, block: number, tx?: string) =>
  log(TOKEN, event("ImpactRetired", 4), { tokenId, holder, amount, ivRetired: 1n }, block, tx);
/** A purchase as the chain shows it: the mint (transfer from zero) and the sale record, in one transaction. */
function purchase(buyer: string, tokenId: bigint, amount: bigint, total: bigint, block: number, saleAddr = SALE2): RawLog[] {
  const tx = hash(++logCounter);
  return [transfer(TOKEN, ZERO, buyer, tokenId, amount, block, tx), soldV2(saleAddr, buyer, tokenId, amount, total, block, tx)];
}
/** A retirement: the burn and the retire record, in one transaction. */
function retirement(holder: string, tokenId: bigint, amount: bigint, block: number): RawLog[] {
  const tx = hash(++logCounter);
  return [transfer(TOKEN, holder, ZERO, tokenId, amount, block, tx), retired(holder, tokenId, amount, block, tx)];
}

class FakeChain implements ChainReader {
  requests = 0;
  maxRange = Infinity;
  failHead = false;
  failLogsFrom: number | null = null; // every request that reaches this block fails
  mangle: (logs: RawLog[]) => RawLog[] = (l) => l;
  constructor(public all: RawLog[], public head: number) {}
  networkId = 421614;
  async chainId() {
    return this.networkId;
  }
  async blockNumber() {
    if (this.failHead) throw new Error("network down");
    return this.head;
  }
  async logs(addresses: string[], from: number, to: number) {
    this.requests += 1;
    if (to - from + 1 > this.maxRange) throw new Error("query exceeds range");
    if (this.failLogsFrom != null && to >= this.failLogsFrom) throw new Error("network down");
    const set = new Set(addresses.map((a) => a.toLowerCase()));
    return this.mangle(this.all.filter((l) => set.has(l.address.toLowerCase()) && Number(l.blockNumber) >= from && Number(l.blockNumber) <= to));
  }
  async blockTime(n: number) {
    return new Date(Date.UTC(2026, 10, 1) + n * 1000);
  }
}

async function seed(db: DB) {
  const [org] = await db.insert(schema.organizations).values({ walletAddress: addr(0xc2), name: "Mangrove Org", slug: "mangrove-org" }).returning();
  const sub = async (v: Partial<typeof schema.impactSubmissions.$inferInsert>) =>
    (await db.insert(schema.impactSubmissions).values({ orgId: org.id, title: "t", description: "d", status: "tokenized", chainId: 421614, ...v }).returning())[0];
  const listing = async (submissionId: string, tokenId: string, v: Partial<typeof schema.listings.$inferInsert> = {}) =>
    (
      await db
        .insert(schema.listings)
        .values({ submissionId, chainId: 421614, tokenId, totalIvWei: "1", maxEditions: 100, pricePerEdition: "622500", currency: TUSDG, beneficiary: CREATOR, easUid: hash(9), metadataUri: "ipfs://x", ...v })
        .returning()
    )[0];
  const two = await sub({
    title: "Mangroves, two areas",
    domain: "environment",
    methodologyVersion: "v0.2",
    proofLevel: "P3",
    ivValue: "56.65",
    domainScores: [{ domain: "environment", score: 50.65 }, { domain: "education", score: 6 }],
    extractedActions: [{ actionType: "mangroves_planted", quantity: 1200, unit: "seedlings" }],
  });
  const old = await sub({ title: "Old method", domain: "animal_welfare", ivValue: "98.49" });
  const small = await sub({ title: "Five editions", domain: "health", methodologyVersion: "v0.2", proofLevel: "P1", ivValue: "10", domainScores: [{ domain: "health", score: 10 }] });
  return { org, two: await listing(two.id, "5"), old: await listing(old.id, "6"), small: await listing(small.id, "7", { maxEditions: 5 }) };
}

/** Alice buys 10 of token 5 and 2 of token 6, gives 3 of token 5 to Bob, retires 4; Bob then buys the last 5 of token 7. */
function story(): RawLog[] {
  logCounter = 0;
  return [
    ...purchase(ALICE, 5n, 10n, 6_225_000n, 4_100),
    ...purchase(ALICE, 6n, 2n, 1_245_000n, 1_200, SALE1),
    transfer(TOKEN, ALICE, BOB, 5n, 3n, 4_300),
    ...retirement(ALICE, 5n, 4n, 4_500),
    ...purchase(BOB, 7n, 5n, 1_000_000n, 4_600),
  ];
}

const NOW = new Date(Date.UTC(2026, 10, 28));
const ids = (bs: { id: string; earned: boolean }[]) => bs.filter((b) => b.earned).map((b) => b.id).sort();

test("buyer progress: points per area, levels, counts and badges from the record", async () => {
  const { db } = await createTestDb();
  await seed(db);
  await syncChain(db, CHAIN, new FakeChain(story(), 6_000), { retryDelayMs: 0 });
  const a = await buyerProgress(db, ALICE.toUpperCase().replace("0X", "0x"), NOW);
  // token 5: 3 held + 4 retired = 7 editions; 50.65/100*0.9*7 = 3.19095 Environment, 6/100*0.9*7 = 0.378 Education
  // token 6 (v0.1, animal welfare, no level): 98.49/100*0.6*2 = 1.18188
  assert.equal(a.points.environment, 3.19095);
  assert.equal(a.points.education, 0.378);
  assert.equal(a.points.animal_welfare, 1.18188);
  assert.deepEqual(a.levels.map((l) => l.level), [2, 1, 1, 0, 0, 0]);
  assert.equal(a.areasOpened, 3);
  assert.equal(a.trwiCount, 2);
  assert.equal(a.editionsRetired, 4);
  assert.deepEqual(ids(a.badges), ["early_buyer", "first_impact", "first_retire", "strong_proof", "three_areas"]);
  assert.equal(a.units.find((u) => u.actionType === "mangroves_planted")?.amount, 84); // 7 of 100 editions of 1200
  assert.deepEqual(a.impactBadges.filter((b) => b.earned).map((b) => b.name), ["10 mangroves"]);
  assert.equal(a.streak.longest, 1);
});

test("buyer progress: Bob closed token 7 and received 3 editions by transfer (they count, no purchase badge for them)", async () => {
  const { db } = await createTestDb();
  await seed(db);
  await syncChain(db, CHAIN, new FakeChain(story(), 6_000), { retryDelayMs: 0 });
  const b = await buyerProgress(db, BOB, NOW);
  assert.ok(ids(b.badges).includes("closed_it"));
  assert.ok(ids(b.badges).includes("early_buyer"));
  assert.equal(b.points.environment, 1.36755); // 3 received editions of token 5
  assert.equal(b.points.health, 6); // 10/5*0.6*5
});

test("withdrawal sets the buyer's points of that tRWI to zero and the ring goes back", async () => {
  const { db } = await createTestDb();
  const s = await seed(db);
  await syncChain(db, CHAIN, new FakeChain(story(), 6_000), { retryDelayMs: 0 });
  await db.update(schema.listings).set({ withdrawnAt: new Date(), withdrawnReason: "false claim", active: false }).where(eq(schema.listings.id, s.two.id));
  const a = await buyerProgress(db, ALICE, NOW);
  assert.equal(a.points.environment, 0);
  assert.equal(a.points.education, 0);
  assert.equal(a.levels[0].level, 0);
  assert.ok(!ids(a.badges).includes("strong_proof"));
  assert.ok(ids(a.badges).includes("first_impact"), "the first purchase still happened");
  assert.equal(a.units.length, 0);
});

test("a creator buying their own tRWI gets no buyer points or badges, and is not counted as a buyer", async () => {
  const { db } = await createTestDb();
  await seed(db);
  logCounter = 0;
  await syncChain(db, CHAIN, new FakeChain([...purchase(CREATOR, 5n, 2n, 1n, 4_100), ...purchase(ALICE, 5n, 1n, 1n, 4_200)], 6_000), { retryDelayMs: 0 });
  const self = await buyerProgress(db, CREATOR, NOW);
  assert.deepEqual(Object.values(self.points), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(ids(self.badges), []);
  const c = await creatorProgress(db, CREATOR);
  assert.equal(c.buyers, 1);
  assert.equal(c.listings.find((l) => l.tokenId === "5")?.sold, 3);
});

test("creator progress: points, levels and badges from listed impacts and sales", async () => {
  const { db } = await createTestDb();
  await seed(db);
  await syncChain(db, CHAIN, new FakeChain(story(), 6_000), { retryDelayMs: 0 });
  const c = await creatorProgress(db, CREATOR);
  assert.equal(c.verifiedImpacts, 3);
  assert.equal(c.points.environment, 45.585); // 50.65 * 0.9
  assert.equal(c.points.animal_welfare, 59.094); // 98.49 * 0.6
  assert.equal(c.points.health, 6);
  assert.deepEqual(c.levels.map((l) => l.level), [1, 2, 1, 0, 0, 1]);
  assert.deepEqual(ids(c.badges), ["c_first_impact", "c_first_sale", "c_proof_2", "c_proof_3", "c_sold_out"]);
  assert.equal(c.buyers, 2);
  const other = await creatorProgress(db, STRANGER);
  assert.equal(other.listings.length, 0);
  assert.deepEqual(ids(other.badges), []);
});
