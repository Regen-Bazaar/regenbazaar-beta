// Buyers on the boards (redesign phase 6): listed only by their own choice, by name, never by wallet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { privateKeyToAccount } from "viem/accounts";
import { createTestDb } from "@rb/db/testing";
import * as schema from "@rb/db/schema";
import type { DB } from "@rb/db";
import { buyerPlaces, buyersBoard } from "../src/lib/boards";
import { joinBoard, leaveBoard, nameIsFree, profileByKey, renameOnBoard } from "../src/lib/board-profile";
import { BOARD_STATEMENT, nameProblem } from "../src/lib/board-constants";
import { SIGN_IN_STATEMENT } from "../src/lib/validator-constants";
import { checkBoardMessage } from "../src/lib/board-auth";
import { buyerProgress } from "../src/lib/purchase-record/progress";
import { parseFeedback } from "../src/lib/feedback";

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const TOKEN = "0x6f2c6f81ddd35199d2e015710c61cc6d8b5de9da"; // the tRWI contract of Arbitrum Sepolia, so listings resolve
const ALICE = addr(0xb1);
const BOB = addr(0xb2);
const CAROL = addr(0xb3);
const CREATOR = addr(0xc1);
const WALLET = /0x[0-9a-fA-F]{40}/;

async function seed(): Promise<DB> {
  const { db } = await createTestDb();
  const [org] = await db.insert(schema.organizations).values({ walletAddress: CREATOR, name: "Mangrove Org", slug: "mangrove-org" }).returning();
  const impact = async (tokenId: string, v: Partial<typeof schema.impactSubmissions.$inferInsert>) => {
    const [s] = await db.insert(schema.impactSubmissions).values({ orgId: org.id, title: `Impact ${tokenId}`, description: "d", status: "tokenized", chainId: 421614, methodologyVersion: "v0.2", proofLevel: "P4", ...v }).returning();
    await db.insert(schema.listings).values({ submissionId: s.id, chainId: 421614, tokenId, totalIvWei: "1", maxEditions: 100, pricePerEdition: "1", currency: addr(0xcc), beneficiary: CREATOR, easUid: hash(Number(tokenId)), metadataUri: "ipfs://x" });
  };
  await impact("5", { domain: "environment", ivValue: "100", domainScores: [{ domain: "environment", score: 100 }] });
  await impact("6", { domain: "education", ivValue: "50", domainScores: [{ domain: "education", score: 50 }] });
  const hold = (wallet: string, tokenId: string, editionsHeld: number) => db.insert(schema.holdings).values({ chainId: 421614, tokenContract: TOKEN, tokenId, wallet, editionsHeld: String(editionsHeld), editionsRetired: "0" } as never);
  await hold(ALICE, "5", 10); // 10 Environment points
  await hold(BOB, "5", 30); // 30 Environment points
  await hold(BOB, "6", 4); // 2 Education points
  await hold(CAROL, "5", 50); // the biggest holder never joins
  await hold(CREATOR, "5", 5); // own impact: no buyer points
  return db;
}

test("a buyer who has not joined is in no board; joining lists the name, never the wallet", async () => {
  const db = await seed();
  assert.deepEqual(await buyersBoard(db, "environment"), []);
  assert.deepEqual(await joinBoard(db, ALICE, "tide_keeper"), { ok: true });
  assert.deepEqual(await joinBoard(db, BOB, "Tuan N."), { ok: true });
  const env = await buyersBoard(db, "environment");
  assert.deepEqual(env.map((r) => [r.name, r.key, r.points, r.trwi, r.level.level]), [["Tuan N.", "tuan n.", 30, 1, 3], ["tide_keeper", "tide_keeper", 10, 1, 2]]);
  const edu = await buyersBoard(db, "education");
  assert.deepEqual(edu.map((r) => [r.name, r.points]), [["Tuan N.", 2]]);
  // Carol holds the most and did not join: she is nowhere.
  for (const area of ["environment", "education", "health"] as const) {
    const json = JSON.stringify(await buyersBoard(db, area));
    assert.doesNotMatch(json, WALLET);
    assert.equal(json.includes("50"), false);
  }
  assert.deepEqual(await buyerPlaces(db, "tide_keeper"), [{ area: "environment", place: 2 }]);
});

test("a creator's own impact gives no place on the buyers board", async () => {
  const db = await seed();
  await joinBoard(db, CREATOR, "the creator");
  assert.deepEqual(await buyersBoard(db, "environment"), []);
});

test("names: unique without regard to case, checked for shape, changeable", async () => {
  const db = await seed();
  await joinBoard(db, ALICE, "Tide Keeper");
  assert.deepEqual(await joinBoard(db, BOB, "tide keeper"), { ok: false, status: 409, error: "This name is taken. Choose another one." });
  assert.equal(await nameIsFree(db, "TIDE  KEEPER"), false);
  assert.equal(await nameIsFree(db, "tide keeper", ALICE), true);
  assert.equal((await joinBoard(db, BOB, "ab")).ok, false);
  assert.ok(nameProblem(ALICE)); // a wallet address is not a name
  assert.ok(nameProblem("0xabc123def"));
  assert.ok(nameProblem("vitalik.eth"));
  assert.ok(nameProblem("see www.example.com"));
  assert.ok(nameProblem("You"));
  assert.ok(nameProblem("<script>"));
  assert.equal(nameProblem("koh.walker"), null);
  assert.equal(nameProblem("Tuan N."), null);
  assert.equal(nameProblem("mangrove_mila"), null);
  await joinBoard(db, BOB, "koh.walker");
  assert.equal((await renameOnBoard(db, BOB, "Tide keeper")).ok, false);
  assert.deepEqual(await renameOnBoard(db, BOB, "Koh Walker"), { ok: true });
  assert.equal((await profileByKey(db, "koh walker"))?.displayName, "Koh Walker");
  assert.equal(await profileByKey(db, "koh.walker"), null);
});

test("leaving hides the profile and the place at once; levels stay", async () => {
  const db = await seed();
  await joinBoard(db, ALICE, "tide_keeper");
  const before = await buyerProgress(db, ALICE);
  await leaveBoard(db, ALICE);
  assert.equal(await profileByKey(db, "tide_keeper"), null);
  assert.deepEqual(await buyersBoard(db, "environment"), []);
  const after = await buyerProgress(db, ALICE);
  assert.deepEqual(after.levels, before.levels);
  assert.equal(after.levels.find((l) => l.area === "environment")?.level, 2);
  // The name is free again.
  assert.equal(await nameIsFree(db, "tide_keeper"), true);
});

test("the signed message: only the board statement, made for this site, opens the board", async () => {
  const account = privateKeyToAccount(hash(0xabc) as `0x${string}`);
  const now = new Date();
  const make = (statement: string, domain = "app.regenbazaar.com") =>
    createSiweMessage({ address: account.address, chainId: 421614, domain, nonce: "a".repeat(32), uri: `https://${domain}`, version: "1", statement, issuedAt: now, expirationTime: new Date(now.getTime() + 5 * 60_000) });
  const good = make(BOARD_STATEMENT);
  const ok = await checkBoardMessage(good, await account.signMessage({ message: good }));
  assert.deepEqual(ok, { ok: true, wallet: account.address.toLowerCase(), nonce: "a".repeat(32) });
  // A message signed to sign in as a validator is refused here.
  const validator = make(SIGN_IN_STATEMENT);
  assert.equal((await checkBoardMessage(validator, await account.signMessage({ message: validator }))).ok, false);
  // Another site's message, and a signature by another wallet.
  const elsewhere = make(BOARD_STATEMENT, "evil.example");
  assert.equal((await checkBoardMessage(elsewhere, await account.signMessage({ message: elsewhere }))).ok, false);
  const other = privateKeyToAccount(hash(0xdef) as `0x${string}`);
  assert.equal((await checkBoardMessage(good, await other.signMessage({ message: good }))).ok, false);
  assert.equal((await checkBoardMessage(`${good}\nextra`, await account.signMessage({ message: `${good}\nextra` }))).ok, false);
});

test("feedback keeps text, page and an optional contact, and no wallet address", () => {
  const ok = parseFeedback({ topic: "wallet", text: `It failed for ${ALICE} twice`, page: `/submission/abc?wallet=${BOB}#x`, contact: " me@example.org ", wallet: CAROL, address: CAROL });
  assert.deepEqual(ok, { ok: true, value: { topic: "wallet", text: "It failed for [address removed] twice", page: "/submission/abc", contact: "me@example.org" } });
  assert.doesNotMatch(JSON.stringify(ok), WALLET);
  assert.equal(parseFeedback({ topic: "wallet", text: "ok" }).ok, false);
  assert.equal(parseFeedback({ topic: "nonsense", text: "long enough" }).ok, false);
  assert.equal(parseFeedback({ topic: "other", text: "x".repeat(2001) }).ok, false);
  assert.equal(parseFeedback({ topic: "other", text: "long enough", contact: ALICE }).ok, false);
  assert.deepEqual(parseFeedback({ topic: "other", text: "long enough", page: "https://evil.example/x" }), { ok: true, value: { topic: "other", text: "long enough", page: "/", contact: null } });
});
