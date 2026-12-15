// Main networks are hidden and closed, and test impact never leaks into them: counts, boards, points and the public
// lists keep the two apart. The one thing that carries over from the beta is the "Beta pioneer" badge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createTestDb } from "@rb/db/testing";
import * as schema from "@rb/db/schema";
import type { DB } from "@rb/db";
import { creatorsBoard, buyersBoard } from "../src/lib/boards";
import { joinBoard } from "../src/lib/board-profile";
import { buyerProgress, creatorProgress, verifiedImpactCount } from "../src/lib/purchase-record/progress";
import { walletHoldings, purchaseHistory, walletPoints } from "../src/lib/purchase-record/read";
import { submissionInScope, scopeChainId } from "../src/lib/network-scope";
import { ENABLED_NETWORKS, LINK_ONLY_NETWORKS, getNetwork, isDeployed, isNetworkKey, isMainnet, mainnetNetworks, networkByChainId } from "../src/lib/networks";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const TOKEN = "0x6f2c6f81ddd35199d2e015710c61cc6d8b5de9da"; // tRWI of Arbitrum Sepolia, so listings resolve
const MAIN_TOKEN = addr(0xdead);
const CREATOR = addr(0xc1);
const BUYER = addr(0xb1);
const CELO = 42220;
const ARB_SEPOLIA = 421614;
const celo = mainnetNetworks().find((n) => n.chain.id === CELO)!;
const arbSepolia = getNetwork("arbitrum-sepolia");

async function seed(): Promise<DB> {
  const { db } = await createTestDb();
  const [org] = await db.insert(schema.organizations).values({ walletAddress: CREATOR, name: "Mangrove Org", slug: "mangrove-org" }).returning();
  const impact = async (tokenId: string, chainId: number, v: Partial<typeof schema.impactSubmissions.$inferInsert> = {}) => {
    const [s] = await db
      .insert(schema.impactSubmissions)
      .values({ orgId: org.id, title: `Impact ${tokenId}`, description: "d", status: "tokenized", chainId, domain: "environment", ivValue: "100", domainScores: [{ domain: "environment", score: 100 }], methodologyVersion: "v0.2", proofLevel: "P4", ...v })
      .returning();
    await db.insert(schema.listings).values({ submissionId: s.id, chainId, tokenId, totalIvWei: "1", maxEditions: 100, pricePerEdition: "1", currency: addr(0xcc), beneficiary: CREATOR, easUid: hash(Number(tokenId)), metadataUri: "ipfs://x" });
    return s;
  };
  await impact("5", ARB_SEPOLIA);
  await impact("6", ARB_SEPOLIA);
  await impact("7", CELO);
  await db.insert(schema.holdings).values({ chainId: ARB_SEPOLIA, tokenContract: TOKEN, tokenId: "5", wallet: BUYER, editionsHeld: "10", editionsRetired: "0" } as never);
  await db.insert(schema.holdings).values({ chainId: CELO, tokenContract: MAIN_TOKEN, tokenId: "7", wallet: BUYER, editionsHeld: "10", editionsRetired: "0" } as never);
  return db;
}

test("the two main networks exist, are hidden, closed and carry no contract", () => {
  assert.deepEqual(mainnetNetworks().map((n) => [n.key, n.chain.id]), [["celo-mainnet", 42220], ["arbitrum-one", 42161]]);
  for (const n of mainnetNetworks()) {
    assert.equal(isMainnet(n), true);
    assert.equal(isDeployed(n), false);
    assert.equal(n.primarySaleVersion, 4);
    assert.equal(n.saleCurrencies.length, 0);
    assert.equal(isNetworkKey(n.key), false); // a visitor cannot select it
    assert.equal(ENABLED_NETWORKS.includes(n.key), false);
    assert.equal(LINK_ONLY_NETWORKS.includes(n.key), false);
    assert.equal(getNetwork(n.key).key, "arbitrum-sepolia"); // a cookie naming it falls back to the default
    assert.equal(networkByChainId(n.chain.id)?.key, n.key); // but the sales switch and the recorder can resolve it
  }
  for (const k of ENABLED_NETWORKS) assert.equal(isMainnet(getNetwork(k)), false);
});

test("a creator's count and board: without a network only test networks count, a main network counts itself", async () => {
  const db = await seed();
  assert.equal(await verifiedImpactCount(db, CREATOR), 2);
  assert.equal(await verifiedImpactCount(db, CREATOR, CELO), 1);
  assert.equal(await verifiedImpactCount(db, CREATOR, ARB_SEPOLIA), 2);
  assert.deepEqual((await creatorsBoard(db, "environment")).map((r) => r.impacts), [2]);
  assert.deepEqual((await creatorsBoard(db, "environment", { chainId: CELO })).map((r) => r.impacts), [1]);
  assert.equal((await creatorProgress(db, CREATOR)).verifiedImpacts, 2);
  assert.equal((await creatorProgress(db, CREATOR)).listings.length, 2);
  assert.equal((await creatorProgress(db, CREATOR, { chainId: CELO })).listings.length, 1);
});

test("public lists: the catalogue counts of a test network leave a main network's impact out, and the other way round", async () => {
  const db = await seed();
  const defaultChain = arbSepolia.chain.id;
  const count = async (net: typeof celo) =>
    (await db.select({ n: sql<number>`count(*)::int` }).from(schema.impactSubmissions).where(and(inArray(schema.impactSubmissions.status, ["verified", "tokenized"]), submissionInScope(net, defaultChain))))[0].n;
  assert.equal(await count(arbSepolia), 2);
  assert.equal(await count(celo), 1);
  // a submission nobody listed yet counts as a test-network one
  await db.insert(schema.impactSubmissions).values({ orgId: (await db.select().from(schema.organizations))[0].id, title: "unlisted", description: "d", status: "verified" });
  assert.equal(await count(arbSepolia), 3);
  assert.equal(await count(celo), 1);
  assert.equal(scopeChainId(celo), CELO);
  assert.equal(scopeChainId(arbSepolia), undefined);
});

test("points start at zero on a main network; test holdings never reach it, main holdings never reach a test network", async () => {
  const db = await seed();
  const test = await buyerProgress(db, BUYER);
  assert.equal(test.holdings.every((h) => h.chainId === ARB_SEPOLIA), true);
  assert.equal(test.points.environment > 0, true);
  const main = await buyerProgress(db, BUYER, new Date(), { chainId: CELO });
  assert.equal(Object.values(main.points).every((p) => p === 0), true);
  assert.equal(main.trwiCount, 0);
  assert.equal(main.levels.every((l) => l.level === 0), true);
  assert.equal((await walletHoldings(db, BUYER, { includeUnlisted: true })).some((h) => h.chainId === CELO), false);
  assert.equal((await walletHoldings(db, BUYER, { includeUnlisted: true, chainId: CELO })).every((h) => h.chainId === CELO), true);
  assert.equal(Object.values((await walletPoints(db, BUYER, { chainId: CELO })).points).every((p) => p === 0), true);
  assert.deepEqual(await purchaseHistory(db, BUYER, { chainId: CELO }), []);
});

test("Beta pioneer: carried to a main network from test activity, never shown on the test networks, never given without activity", async () => {
  const db = await seed();
  // BUYER held tokens on a test network: the badge shows on the main network
  const main = await buyerProgress(db, BUYER, new Date(), { chainId: CELO });
  const badge = main.badges.find((b) => b.id === "beta_pioneer");
  assert.equal(badge?.earned, true);
  assert.equal(badge?.name, "Beta pioneer");
  // on the test networks it is not added (the whole beta shows there)
  assert.equal((await buyerProgress(db, BUYER)).badges.some((b) => b.id === "beta_pioneer"), false);
  // a wallet with nothing on a test network gets none
  assert.equal((await buyerProgress(db, addr(0xfe), new Date(), { chainId: CELO })).badges.some((b) => b.id === "beta_pioneer"), false);
  // a creator with a test listing gets it on the main network too
  assert.equal((await creatorProgress(db, CREATOR, { chainId: CELO })).badges.some((b) => b.id === "beta_pioneer"), true);
  assert.equal((await creatorProgress(db, CREATOR)).badges.some((b) => b.id === "beta_pioneer"), false);
});

test("the buyers board of a main network lists nobody from the test networks", async () => {
  const db = await seed();
  assert.deepEqual(await joinBoard(db, BUYER, "tide_keeper"), { ok: true });
  assert.equal((await buyersBoard(db, "environment")).length, 1);
  assert.deepEqual(await buyersBoard(db, "environment", { chainId: CELO }), []);
});

test("the sales switch lists the main networks as closed", async () => {
  const { defaultSalesState } = await import("../src/lib/sales-switch");
  for (const n of mainnetNetworks()) assert.equal(defaultSalesState(n), "closed");
});

test("Beta pioneer also covers a wallet that only received editions by transfer", async () => {
  const db = await seed();
  const RECEIVER = addr(0xe1);
  await db.insert(schema.editionEvents).values({ chainId: ARB_SEPOLIA, contract: TOKEN, tokenContract: TOKEN, kind: "transferred", tokenId: "5", amount: "1", wallet: null, fromAddress: BUYER, toAddress: RECEIVER, blockNumber: 1, blockTime: new Date(), txHash: hash(99), logIndex: 0 } as never);
  assert.equal((await buyerProgress(db, RECEIVER, new Date(), { chainId: CELO })).badges.some((b) => b.id === "beta_pioneer"), true);
});
