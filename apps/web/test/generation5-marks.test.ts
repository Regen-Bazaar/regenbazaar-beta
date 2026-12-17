// Generation 5: the recorder reads ImpactWithdrawn and ImpactReinstated by attestation UID and the listing follows.
// Real job against in-memory Postgres (PGlite) and a fake chain; nothing touches a network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, type AbiEvent } from "viem";
import { eq } from "drizzle-orm";
import { createTestDb } from "@rb/db/testing";
import * as schema from "@rb/db/schema";
import type { DB } from "@rb/db";
import type { RecordedChain } from "../src/lib/purchase-record/contracts";
import { decodeMarks, plainName, RECORD_EVENTS, type RawLog } from "../src/lib/purchase-record/events";
import { syncChain, type ChainReader } from "../src/lib/purchase-record/sync";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const TOKEN5 = addr(0x75);
const TOKEN4 = addr(0x74);
const ADMIN = addr(0xad);
// 78-digit token number: the UID itself
const UID = ("0x" + "ff".repeat(32)) as `0x${string}`;
const UID_OTHER = ("0x" + "ab".repeat(32)) as `0x${string}`;
const CHAIN: RecordedChain = {
  chainId: 421614,
  maxRange: 5_000,
  confirmations: 2,
  contracts: [
    { address: TOKEN5 as `0x${string}`, role: "token", token: TOKEN5 as `0x${string}`, generation: 5, startBlock: 100 },
    { address: TOKEN4 as `0x${string}`, role: "token", token: TOKEN4 as `0x${string}`, generation: 4, startBlock: 100 },
  ],
  currencies: [],
};
const event = (name: string) => RECORD_EVENTS.find((e) => e.name === name) as AbiEvent;
let n = 0;
function mark(token: string, name: "ImpactWithdrawn" | "ImpactReinstated", uid: string, block: number, reason = "ipfs://why"): RawLog {
  const e = event(name);
  const args = { easUID: uid, tokenId: BigInt(uid), by: ADMIN, reasonURI: reason };
  const topics = encodeEventTopics({ abi: [e], eventName: e.name, args } as never) as string[];
  const plain = e.inputs.filter((i) => !i.indexed);
  const data = plain.length ? encodeAbiParameters(plain as never, plain.map((i) => (args as Record<string, unknown>)[i.name!]) as never) : "0x";
  return { address: token, topics, data, blockNumber: block, transactionHash: hash(++n), logIndex: ++n };
}
class Fake implements ChainReader {
  constructor(public all: RawLog[], public head: number) {}
  async chainId() {
    return 421614;
  }
  async blockNumber() {
    return this.head;
  }
  async logs(addresses: string[], from: number, to: number) {
    const set = new Set(addresses.map((a) => a.toLowerCase()));
    return this.all.filter((l) => set.has(l.address.toLowerCase()) && Number(l.blockNumber) >= from && Number(l.blockNumber) <= to);
  }
  async blockTime(b: number) {
    return new Date(Date.UTC(2026, 11, 1) + b * 1000);
  }
}
async function listingFor(db: DB, uid: string, generation = 5) {
  const [org] = await db.insert(schema.organizations).values({ walletAddress: addr(0xc2 + n++), name: "Org", slug: `org-${n}` }).returning();
  const [sub] = await db.insert(schema.impactSubmissions).values({ orgId: org.id, title: "t", description: "d", status: "tokenized", chainId: 421614 }).returning();
  const [l] = await db
    .insert(schema.listings)
    .values({ submissionId: sub.id, chainId: 421614, tokenId: BigInt(uid).toString(), totalIvWei: "1", maxEditions: 100, pricePerEdition: "1000000", currency: addr(0), beneficiary: addr(0xc1), easUid: uid, metadataUri: "ipfs://x", contractGeneration: generation, pausedByCreatorAt: new Date() })
    .returning();
  return l.id;
}
const stateOf = async (db: DB, id: string) => (await db.select().from(schema.listings).where(eq(schema.listings.id, id)))[0];

test("a withdrawn mark on the chain withdraws the listing, a later reinstated mark puts it back", async () => {
  const { db } = await createTestDb();
  const id = await listingFor(db, UID);
  const other = await listingFor(db, UID_OTHER);
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactWithdrawn", UID, 200)], 300), { retryDelayMs: 0 });
  const w = await stateOf(db, id);
  assert.ok(w.withdrawnAt, "withdrawn");
  assert.equal(w.withdrawnReason, "ipfs://why");
  assert.equal(w.active, false);
  assert.equal((await stateOf(db, other)).withdrawnAt, null, "another impact is untouched");
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactWithdrawn", UID, 200), mark(TOKEN5, "ImpactReinstated", UID, 350)], 400), { retryDelayMs: 0 });
  const r = await stateOf(db, id);
  assert.equal(r.withdrawnAt, null);
  assert.equal(r.withdrawnReason, null);
  assert.equal(r.active, true);
});

test("reading the same marks twice stores them once and changes nothing", async () => {
  const { db } = await createTestDb();
  const id = await listingFor(db, UID);
  const chain = new Fake([mark(TOKEN5, "ImpactWithdrawn", UID, 200)], 300);
  await syncChain(db, CHAIN, chain, { retryDelayMs: 0 });
  const first = (await stateOf(db, id)).withdrawnAt;
  await db.update(schema.recordCursors).set({ lastBlock: 99 }); // read the range again
  await syncChain(db, CHAIN, chain, { retryDelayMs: 0 });
  assert.equal((await db.select().from(schema.impactMarks)).length, 1);
  assert.equal((await stateOf(db, id)).withdrawnAt?.getTime(), first?.getTime());
});

test("only generation 5 token contracts count, and a listing of another generation is never touched", async () => {
  const { db } = await createTestDb();
  const old = await listingFor(db, UID, 4);
  await syncChain(db, CHAIN, new Fake([mark(TOKEN4, "ImpactWithdrawn", UID, 200)], 300), { retryDelayMs: 0 });
  assert.equal((await db.select().from(schema.impactMarks)).length, 0);
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactWithdrawn", UID, 200)], 300), { retryDelayMs: 0 });
  assert.equal((await stateOf(db, old)).withdrawnAt, null, "generation 4 listing keeps its own rules");
});

test("decodeMarks keeps the exact UID and skips unknown contracts", () => {
  const logs = [mark(TOKEN5, "ImpactWithdrawn", UID, 200), mark(addr(0x99), "ImpactWithdrawn", UID, 200)];
  const got = decodeMarks(CHAIN, logs);
  assert.equal(got.length, 1);
  assert.equal(got[0].easUid, UID);
  assert.equal(got[0].kind, "withdrawn");
});

test("a reinstated record stays off sale while the impact has a newer live listing", async () => {
  const { db } = await createTestDb();
  const id = await listingFor(db, UID);
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactWithdrawn", UID, 200)], 300), { retryDelayMs: 0 });
  const old = await stateOf(db, id);
  const { id: _id, createdAt: _at, ...copy } = old;
  const [again] = await db.insert(schema.listings).values({ ...copy, easUid: UID_OTHER, tokenId: BigInt(UID_OTHER).toString(), active: true, withdrawnAt: null, withdrawnReason: null }).returning();
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactReinstated", UID, 350)], 400), { retryDelayMs: 0 });
  const r = await stateOf(db, id);
  assert.equal(r.withdrawnAt, null, "the chain no longer marks it withdrawn");
  assert.equal(r.active, false, "but it is not sold next to the new record");
  assert.equal((await stateOf(db, again.id)).active, true);
});

test("two records of one impact reinstated together: only the newer one goes back on sale", async () => {
  const { db } = await createTestDb();
  const id = await listingFor(db, UID);
  const { id: _id, createdAt: _at, ...copy } = await stateOf(db, id);
  const [newer] = await db.insert(schema.listings).values({ ...copy, easUid: UID_OTHER, tokenId: BigInt(UID_OTHER).toString(), createdAt: new Date(Date.now() + 60_000) }).returning();
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactWithdrawn", UID, 200), mark(TOKEN5, "ImpactWithdrawn", UID_OTHER, 210)], 300), { retryDelayMs: 0 });
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactReinstated", UID, 350), mark(TOKEN5, "ImpactReinstated", UID_OTHER, 351)], 400), { retryDelayMs: 0 });
  assert.equal((await stateOf(db, id)).active, false);
  assert.equal((await stateOf(db, newer.id)).active, true);
});

/** An older and a newer record of one impact, both withdrawn on the chain (blocks 200 and 210, read up to 300). */
async function twoWithdrawn() {
  const { db } = await createTestDb();
  const older = await listingFor(db, UID);
  const { id: _id, createdAt: _at, ...copy } = await stateOf(db, older);
  const [n] = await db.insert(schema.listings).values({ ...copy, easUid: UID_OTHER, tokenId: BigInt(UID_OTHER).toString(), createdAt: new Date(Date.now() + 60_000) }).returning();
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactWithdrawn", UID, 200), mark(TOKEN5, "ImpactWithdrawn", UID_OTHER, 210)], 300), { retryDelayMs: 0 });
  const onSale = async () => [(await stateOf(db, older)).active, (await stateOf(db, n.id)).active];
  return { db, older, newer: n.id, onSale };
}

test("two records reinstated at different times: the newer one sells, whichever comes first", async () => {
  for (const [first, second, between] of [[UID, UID_OTHER, [true, false]], [UID_OTHER, UID, [false, true]]] as const) {
    const { db, onSale } = await twoWithdrawn();
    assert.deepEqual(await onSale(), [false, false]);
    await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactReinstated", first, 350)], 400), { retryDelayMs: 0 });
    assert.deepEqual(await onSale(), between);
    await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactReinstated", second, 450)], 500), { retryDelayMs: 0 });
    assert.deepEqual(await onSale(), [false, true]);
  }
});

test("a record kept off sale never blocks the newer one from coming back", async () => {
  const { db, onSale } = await twoWithdrawn();
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactReinstated", UID, 350), mark(TOKEN5, "ImpactReinstated", UID_OTHER, 351)], 400), { retryDelayMs: 0 });
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactWithdrawn", UID_OTHER, 450)], 500), { retryDelayMs: 0 });
  assert.deepEqual(await onSale(), [false, false], "the older record does not sell in its place");
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactReinstated", UID_OTHER, 550)], 600), { retryDelayMs: 0 });
  assert.deepEqual(await onSale(), [false, true]);
});

test("an older record stopped by its creator cannot be resumed next to the newer one", async () => {
  const { db, older, onSale } = await twoWithdrawn();
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactReinstated", UID, 350)], 400), { retryDelayMs: 0 });
  await db.update(schema.listings).set({ active: false, pausedByCreatorAt: new Date() }).where(eq(schema.listings.id, older));
  await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactReinstated", UID_OTHER, 450)], 500), { retryDelayMs: 0 });
  assert.deepEqual(await onSale(), [false, true]);
  assert.equal((await stateOf(db, older)).pausedByCreatorAt, null);
});

test("a reason with a NUL character is stored without it and does not stop the recorder", async () => {
  const { db } = await createTestDb();
  const id = await listingFor(db, UID);
  const r = await syncChain(db, CHAIN, new Fake([mark(TOKEN5, "ImpactWithdrawn", UID, 200, "a\u0000b")], 300), { retryDelayMs: 0 });
  assert.equal(r.error, undefined);
  assert.equal((await stateOf(db, id)).withdrawnReason, "a\uFFFDb");
});

test("a name written into a statement is shown without control and text-direction characters", () => {
  assert.equal(plainName("  Wo\u202Erld\uFEFF\u200B O'Brien \"&\" \\ \n "), "World O'Brien \"&\" \\");
  assert.equal(plainName("\u0645\u06CC\u200C\u0646\u0627"), "\u0645\u06CC\u200C\u0646\u0627");
  assert.equal(plainName("\u202E\u2066"), null);
  assert.equal(plainName("\u200D \u200C"), null);
  assert.equal(plainName(null), null);
});
