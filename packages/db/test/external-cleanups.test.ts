import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../src/testing.ts";
import type { DB } from "../src/client.ts";
import * as schema from "../src/schema.ts";
import { CleanupTakenError, findCleanupHolder, normalizeCid, noteDuplicateCleanup, reserveCleanup, type CleanupReservation } from "../src/external-cleanups.ts";

// Celo #11 and Base #2 are one cleanup recorded on two chains: the same before and after photos.
const BEFORE = "QmUgLSivcNQ6Z34ovAgE93Bts6Rwyeze1X8QbxhawN85tw";
const AFTER = "QmRsdUBZQi8WhCioHM76npHLp4BQxcr5KVTqmQixcgseec";
const CELO = { source: "celo-submission-v1", chainId: 42220, contract: "0x2f3654f0ad8117c41185c589dcd0ea22522fe5af" };
const BASE = { source: "base-cleanup-v1", chainId: 8453, contract: "0x69715d43ea6d46f65045fce2391d9b7f89ec819f" };

async function setup() {
  const { db: raw } = await createTestDb();
  const db = raw as unknown as DB;
  const [org] = await db.insert(schema.organizations).values({ walletAddress: "0x" + "a".repeat(40), name: "o", slug: "o" }).returning();
  const impact = async () =>
    (await db.insert(schema.impactSubmissions).values({ orgId: org.id, title: "t", description: "d", status: "pending_verification" }).returning())[0].id;
  const reservation = async (key: typeof CELO, submissionId: string, photoCids: string[]): Promise<CleanupReservation> => ({
    ...key,
    submissionId,
    impactId: await impact(),
    submitter: "0x" + "B".repeat(40),
    ownerWallet: "0x" + "a".repeat(40),
    photoCids,
    snapshot: { schemaVersion: 1 },
    readAt: new Date(),
  });
  const rows = () => db.select().from(schema.externalCleanups);
  const photos = () => db.select().from(schema.externalCleanupPhotos);
  return { db, reservation, rows, photos };
}

test("one spelling for one file", () => {
  const v1 = normalizeCid(BEFORE);
  assert.match(v1, /^bafybei[a-z2-7]{52}$/);
  assert.equal(normalizeCid(`ipfs://${BEFORE}`), v1);
  assert.equal(normalizeCid(`https://gateway.pinata.cloud/ipfs/${BEFORE}?x=1`), v1);
  assert.equal(normalizeCid(v1.toUpperCase()), v1);
  assert.equal(normalizeCid("  "), "");
  assert.notEqual(normalizeCid(AFTER), v1);
});

test("the same cleanup cannot be reserved twice", async () => {
  const t = await setup();
  await reserveCleanup(t.db, await t.reservation(CELO, "10", ["bafkreione0000000000000000000000", "bafkreitwo0000000000000000000000"]));
  const again = await t.reservation(CELO, "10", ["bafkreiother00000000000000000000"]);
  await assert.rejects(reserveCleanup(t.db, again), (e) => e instanceof CleanupTakenError && e.reason === "id");
  assert.equal((await t.rows()).length, 1);
  assert.equal((await t.photos()).length, 2);
  // and the unique key itself refuses it, without the code's check
  const [first] = await t.rows();
  const { id: _id, ...copy } = first;
  await assert.rejects(t.db.insert(schema.externalCleanups).values(copy));
});

test("Base #2 is refused when Celo #11 is reserved: same photos, written as a duplicate", async () => {
  const t = await setup();
  const celo = await reserveCleanup(t.db, await t.reservation(CELO, "11", [BEFORE, AFTER]));
  const base = await t.reservation(BASE, "2", [`ipfs://${BEFORE}`, AFTER]);
  await assert.rejects(reserveCleanup(t.db, base), (e) => e instanceof CleanupTakenError && e.reason === "photo" && e.holder.id === celo.id);
  assert.equal((await t.rows()).length, 1);
  await noteDuplicateCleanup(t.db, base, celo.id);
  await noteDuplicateCleanup(t.db, base, celo.id); // twice changes nothing
  const [dup] = await t.db.select().from(schema.externalCleanups).where(eq(schema.externalCleanups.source, BASE.source));
  assert.equal(dup.state, "duplicate");
  assert.equal(dup.duplicateOf, celo.id);
  assert.equal(dup.impactId, null);
  assert.equal((await t.rows()).length, 2);
  assert.equal((await t.photos()).length, 2); // the refused cleanup registered nothing of its own
  await assert.rejects(reserveCleanup(t.db, base), /was refused before/);
});

test("a photo of a refused duplicate that nobody holds stays free", async () => {
  const t = await setup();
  const a = await reserveCleanup(t.db, await t.reservation(CELO, "1", [BEFORE]));
  await noteDuplicateCleanup(t.db, await t.reservation(CELO, "2", [BEFORE, AFTER]), a.id);
  await reserveCleanup(t.db, await t.reservation(CELO, "3", [AFTER]));
});

test("a photo text longer than the column is stored as its fingerprint and still blocks a second use", async () => {
  const t = await setup();
  const long = "x".repeat(500);
  assert.match(normalizeCid(long), /^sha256:[0-9a-f]{64}$/);
  await reserveCleanup(t.db, await t.reservation(CELO, "4", [long]));
  await assert.rejects(reserveCleanup(t.db, await t.reservation(CELO, "5", [long])), CleanupTakenError);
});

test("one shared photo is enough, whatever the state of the row that holds it", async () => {
  const t = await setup();
  const first = await reserveCleanup(t.db, await t.reservation(CELO, "0", ["bafkreishared000000000000000000", "bafkreia000000000000000000000000"]));
  for (const state of ["listed", "sold", "withdrawn", "voided"]) {
    await t.db.update(schema.externalCleanups).set({ state }).where(eq(schema.externalCleanups.id, first.id));
    const next = await t.reservation(CELO, "8", ["bafkreinew0000000000000000000000", "bafkreishared000000000000000000"]);
    assert.equal((await findCleanupHolder(t.db, next))?.reason, "photo", state);
    await assert.rejects(reserveCleanup(t.db, next), CleanupTakenError, state);
  }
});

test("two reservations of one cleanup at the same moment: exactly one succeeds", async () => {
  const t = await setup();
  const [a, b] = [await t.reservation(CELO, "6", [BEFORE]), await t.reservation(CELO, "6", [BEFORE])];
  const done = await Promise.allSettled([reserveCleanup(t.db, a), reserveCleanup(t.db, b)]);
  assert.deepEqual(done.map((d) => d.status).sort(), ["fulfilled", "rejected"]);
  assert.equal((await t.rows()).length, 1);
});

test("a failed transaction around the reservation leaves no row and no photo", async () => {
  const t = await setup();
  const r = await t.reservation(CELO, "7", [BEFORE]);
  await assert.rejects(
    t.db.transaction(async (tx) => {
      await reserveCleanup(tx as unknown as DB, r);
      throw new Error("listing failed");
    }),
    /listing failed/,
  );
  assert.equal((await t.rows()).length, 0);
  assert.equal((await t.photos()).length, 0);
});

test("a cleanup without photos is not registered", async () => {
  const t = await setup();
  await assert.rejects(reserveCleanup(t.db, await t.reservation(CELO, "5", ["", " "])), /without photos/);
  assert.equal((await t.rows()).length, 0);
});

test("normalizeCid: trailing slashes go, a long run of '/' inside stays and is fast", () => {
  assert.equal(normalizeCid("ipfs://bafyabcdefghijklmnopqrstuvwxyz234567///"), "bafyabcdefghijklmnopqrstuvwxyz234567");
  const hostile = "/".repeat(200_000) + "x";
  const t0 = performance.now();
  normalizeCid(hostile);
  assert.ok(performance.now() - t0 < 1000);
});
