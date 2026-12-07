// The public side of partners: only public partners are ever read, and a switched-off row reads as stopped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "@rb/db/testing";
import { partners } from "@rb/db/schema";
import { publicPartners } from "../src/lib/partners";
import { listedPartners, partnerState } from "../src/lib/partner-public";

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
