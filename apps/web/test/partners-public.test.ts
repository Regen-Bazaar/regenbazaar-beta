// The public side of partners: only public partners are ever read, and a switched-off row reads as stopped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "@rb/db/testing";
import { impactSubmissions, listings, organizations, partners } from "@rb/db/schema";
import { publicPartners } from "../src/lib/partners";
import { listedPartners, partnerState, shelfPartners } from "../src/lib/partner-public";
import { SORTS, filterItems, sortItems, type CatItem } from "../src/lib/catalogue";
import { loadCatalogue } from "../src/lib/catalogue-load";
import { DEFAULT_NETWORK_KEY, getNetwork } from "../src/lib/networks";

const wallet = "0x" + "1".repeat(40);

test("only public partners with a public state are read, in alphabetical order", async () => {
  const { db } = await createTestDb();
  await db.insert(partners).values([
    { name: "Zeta", slug: "zeta", payoutAddress: wallet, feeBps: 250, public: true },
    { name: "Alpha", slug: "alpha", payoutAddress: wallet, feeBps: 250, public: true, status: "ended" },
    { name: "Hidden", slug: "hidden", payoutAddress: wallet, feeBps: 250 },
    { name: "Invited", slug: "invited", payoutAddress: wallet, feeBps: 250, public: true, status: "invited" },
    { name: "Off", slug: "off", payoutAddress: wallet, feeBps: 250, public: true, active: false },
  ]);
  const read = await publicPartners(db);
  assert.deepEqual(read.map((p) => p.slug), ["alpha", "off", "zeta"]);
  assert.equal(read.find((p) => p.slug === "off")?.state, "suspended");
  assert.deepEqual(listedPartners(read).map((p) => p.slug), ["zeta"]);
});

test("partner state: the active flag wins over the status", () => {
  assert.equal(partnerState({ active: true, status: "closed" }), "closed");
  assert.equal(partnerState({ active: false, status: "active" }), "suspended");
  assert.equal(partnerState({ active: true, status: "accepted" }), null);
});

const row = (id: string, partner: string | null, p: Partial<CatItem> = {}): CatItem => ({
  id, title: id, area: "environment", country: null, sdg: [], proof: 2, iv: 10, v02: true, created: Number(id), price: 1, left: 50, buyable: true, partner, ...p,
});

test("filter by partner: one, any, and none chosen", () => {
  const rows = [row("1", "decleanup"), row("2", null), row("3", "reef")];
  const ids = (partner?: string) => filterItems(rows, { partner }).map((r) => r.id);
  assert.deepEqual(ids("decleanup"), ["1"]);
  assert.deepEqual(ids("any"), ["1", "3"]);
  assert.deepEqual(ids(), ["1", "2", "3"]);
});

test("a partner never changes the order of the list", () => {
  const plain = [row("1", null, { price: 3, proof: 1 }), row("2", null, { price: 1, proof: 3 }), row("3", null, { price: 2 })];
  const marked = plain.map((r, i) => ({ ...r, partner: i === 0 ? "decleanup" : null }));
  for (const s of SORTS) assert.deepEqual(sortItems(marked, s.key).map((r) => r.id), sortItems(plain, s.key).map((r) => r.id), s.key);
});

test("the From partners block is absent when no partner impact is on sale", async () => {
  const { db } = await createTestDb();
  await db.insert(partners).values({ name: "DeCleanup", slug: "decleanup", payoutAddress: wallet, feeBps: 250, public: true });
  const list = await publicPartners(db);
  assert.equal(shelfPartners(list, [row("1", null)]).length, 0);
  assert.equal(shelfPartners(list, [row("1", "decleanup", { buyable: false })]).length, 0);
  assert.equal(shelfPartners(list, [row("1", "decleanup")])[0].onSale.length, 1);
});

test("a partner that is not public gives no mark, no filter value and no block", async () => {
  const { db } = await createTestDb();
  const [org] = await db.insert(organizations).values({ walletAddress: wallet, name: "Creator", slug: "creator" }).returning();
  const made = await db
    .insert(partners)
    .values([
      { name: "Shown", slug: "shown", payoutAddress: wallet, feeBps: 250, public: true },
      { name: "TEST hidden", slug: "test-hidden", payoutAddress: wallet, feeBps: 250 },
    ])
    .returning();
  const network = getNetwork(DEFAULT_NETWORK_KEY);
  for (const [i, p] of made.entries()) {
    const [s] = await db.insert(impactSubmissions).values({ orgId: org.id, title: p.name, description: "d", status: "tokenized" }).returning();
    await db.insert(listings).values({
      submissionId: s.id, chainId: network.chain.id, tokenId: String(i + 1), totalIvWei: "1", maxEditions: 100,
      pricePerEdition: "1", currency: wallet, beneficiary: wallet, easUid: "0x" + "0".repeat(64), metadataUri: "ipfs://x", partnerId: p.id,
    });
  }
  const rows = await loadCatalogue(db, network);
  assert.deepEqual(rows.map((r) => [r.title, r.partner, r.card.partner?.name ?? null]).sort(), [["Shown", "shown", "Shown"], ["TEST hidden", null, null]]);
  const list = await publicPartners(db);
  assert.deepEqual(list.map((p) => p.slug), ["shown"]);
  assert.deepEqual(shelfPartners(list, rows).map((x) => x.partner.slug), ["shown"]);
});
