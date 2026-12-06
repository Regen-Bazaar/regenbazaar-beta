// Boards per impact area (redesign phase 6): creators only here; the buyers board has its own test file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "@rb/db/testing";
import * as schema from "@rb/db/schema";
import { creatorsBoard } from "../src/lib/boards";
import { creatorProgress, verifiedImpactCount } from "../src/lib/purchase-record/progress";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

async function seed() {
  const { db } = await createTestDb();
  const org = async (n: number, name: string, slug: string) => (await db.insert(schema.organizations).values({ walletAddress: addr(n), name, slug }).returning())[0];
  const a = await org(0xa1, "Green Coast", "green-coast");
  const b = await org(0xb1, "Blue Shore", "blue-shore");
  let token = 0;
  const impact = async (o: typeof a, v: Partial<typeof schema.impactSubmissions.$inferInsert>, l: Partial<typeof schema.listings.$inferInsert> = {}) => {
    const [s] = await db.insert(schema.impactSubmissions).values({ orgId: o.id, title: "t", description: "d", status: "tokenized", chainId: 421614, methodologyVersion: "v0.2", proofLevel: "P4", ...v }).returning();
    await db.insert(schema.listings).values({ submissionId: s.id, chainId: 421614, tokenId: String(++token), totalIvWei: "1", maxEditions: 100, pricePerEdition: "1", currency: addr(0xcc), beneficiary: o.walletAddress, easUid: hash(token), metadataUri: "ipfs://x", ...l });
  };
  await impact(a, { domain: "environment", ivValue: "70", domainScores: [{ domain: "environment", score: 60 }, { domain: "education", score: 10 }] });
  await impact(a, { domain: "environment", ivValue: "20", domainScores: [{ domain: "environment", score: 20 }] });
  await impact(b, { domain: "environment", ivValue: "30", domainScores: [{ domain: "environment", score: 30 }] });
  await impact(b, { domain: "health", ivValue: "500", domainScores: [{ domain: "health", score: 500 }] }, { withdrawnAt: new Date(), withdrawnReason: "false claim" });
  return db;
}

test("a board holds one area: points of other areas never count", async () => {
  const db = await seed();
  const env = await creatorsBoard(db, "environment");
  assert.deepEqual(env.map((r) => [r.slug, r.points, r.impacts, r.level.level]), [["green-coast", 80, 2, 2], ["blue-shore", 30, 1, 1]]);
  const edu = await creatorsBoard(db, "education");
  // the count is the creator's verified impacts on the network, the same in every area
  assert.deepEqual(edu.map((r) => [r.slug, r.points, r.impacts]), [["green-coast", 10, 2]]);
});

test("a withdrawn impact gives no place on a board; an area with nobody is empty", async () => {
  const db = await seed();
  assert.deepEqual(await creatorsBoard(db, "health"), []);
  assert.deepEqual(await creatorsBoard(db, "poverty"), []);
});

test("no board row carries a wallet address", async () => {
  const db = await seed();
  for (const area of ["environment", "education"] as const) {
    assert.doesNotMatch(JSON.stringify(await creatorsBoard(db, area)), /0x[0-9a-fA-F]{40}/);
  }
});

test("one count of verified impacts: board, profile and the shared function agree, per network", async () => {
  const db = await seed();
  const [first] = await db.select().from(schema.listings).where(eq(schema.listings.beneficiary, addr(0xa1))).limit(1);
  await db.update(schema.listings).set({ chainId: 11142220 }).where(eq(schema.listings.id, first.id));
  const board = await creatorsBoard(db, "environment", { chainId: 421614 });
  const profile = await creatorProgress(db, addr(0xa1), { chainId: 421614 });
  assert.equal(board.find((r) => r.slug === "green-coast")?.impacts, 1);
  assert.equal(profile.verifiedImpacts, 1);
  assert.equal(await verifiedImpactCount(db, addr(0xa1), 421614), 1);
  assert.equal(await verifiedImpactCount(db, addr(0xa1), 11142220), 1);
  assert.equal(await verifiedImpactCount(db, addr(0xa1)), 2);
  assert.equal((await creatorProgress(db, addr(0xa1), { chainId: 11142220 })).listings.length, 1);
});
