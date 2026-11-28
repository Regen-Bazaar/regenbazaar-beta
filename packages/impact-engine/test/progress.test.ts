import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyAreaPoints, IMPACT_AREAS, type AreaPoints, type PointsImpact } from "../src/points.ts";
import {
  areaLevel,
  boughtLast,
  buyerBadges,
  buyerRank,
  closestBadge,
  creatorBadges,
  creatorLevels,
  creatorPoints,
  fmtPointsToGo,
  impactBadges,
  nextUp,
  purchaseMoments,
  shareUnits,
  streak,
  sumUnits,
  BUYER_BADGES,
  CREATOR_BADGES,
  type BuyerBadgeInput,
  type BuyerHolding,
  type CreatorImpact,
  type TokenSales,
  type WalletEvent,
} from "../src/progress.ts";

const W = "0x00000000000000000000000000000000000000b1";
const C1 = "0x00000000000000000000000000000000000000c1";
const C2 = "0x00000000000000000000000000000000000000c2";
const d = (s: string) => new Date(s + "T12:00:00Z");
const NOW = d("2026-11-28");

const pts = (over: Partial<AreaPoints> = {}): AreaPoints => ({ ...emptyAreaPoints(), ...over });
const levels = (p: Partial<AreaPoints>) => IMPACT_AREAS.map((a) => areaLevel(a, p[a] ?? 0, "buyer"));

function impact(over: Partial<PointsImpact> = {}): PointsImpact {
  return { methodologyVersion: "v0.2", domain: "environment", ivValue: 30, domainScores: [{ domain: "environment", score: 30 }], proofLevel: "P2", maxEditions: 100, withdrawn: false, creatorWallets: [C1], ...over };
}

function holding(token: string, over: Partial<BuyerHolding> = {}): BuyerHolding {
  return { token, creator: C1, editions: 1, retired: 0, proofLevel: "P2", withdrawn: false, own: false, points: pts({ environment: 0.24 }), ...over };
}

function input(over: Partial<BuyerBadgeInput> = {}): BuyerBadgeInput {
  return { wallet: W, holdings: [], events: [], sales: new Map(), levels: levels({}), now: NOW, ...over };
}

const earned = (bs: { id: string; earned: boolean }[]) => bs.filter((b) => b.earned).map((b) => b.id).sort();

// ---------- levels ----------

test("buyer thresholds: Seed from the first edition, then 3, 15, 60, 250", () => {
  assert.equal(areaLevel("environment", 0, "buyer").level, 0);
  assert.equal(areaLevel("environment", 0.01, "buyer").level, 1);
  assert.equal(areaLevel("environment", 0.01, "buyer").name, "Seed");
  assert.equal(areaLevel("environment", 2.99, "buyer").level, 1);
  assert.equal(areaLevel("environment", 3, "buyer").name, "Sprout");
  assert.equal(areaLevel("environment", 15, "buyer").name, "Sapling");
  assert.equal(areaLevel("environment", 60, "buyer").name, "Tree");
  assert.equal(areaLevel("environment", 250, "buyer").name, "Grove");
  assert.equal(areaLevel("environment", 9999, "buyer").level, 5);
});

test("creator thresholds: Seed from the first verified impact, then 50, 200, 800, 3000", () => {
  assert.equal(areaLevel("education", 0, "creator", true).level, 1);
  assert.equal(areaLevel("education", 49.9, "creator", true).level, 1);
  assert.equal(areaLevel("education", 50, "creator", true).level, 2);
  assert.equal(areaLevel("education", 200, "creator", true).level, 3);
  assert.equal(areaLevel("education", 800, "creator", true).level, 4);
  assert.equal(areaLevel("education", 3000, "creator", true).level, 5);
  assert.equal(areaLevel("education", 100, "creator", false).level, 0);
});

test("points to the next level and how full the ring is", () => {
  const l = areaLevel("environment", 9.6, "buyer");
  assert.equal(l.level, 2);
  assert.equal(l.toNext, 5.4);
  assert.equal(fmtPointsToGo(l.toNext!), "5.4");
  assert.ok(Math.abs(l.progress - (9.6 - 3) / 12) < 1e-9);
  assert.equal(areaLevel("environment", 300, "buyer").toNext, null);
  assert.equal(areaLevel("environment", 300, "buyer").progress, 1);
  assert.equal(fmtPointsToGo(0.01), "0.1"); // never reads 0 while points are missing
  assert.equal(fmtPointsToGo(138), "138");
});

test("no overall level: six rings, one per area, and Next up picks one area", () => {
  const ls = levels({ environment: 9.6, education: 1.2 });
  assert.equal(ls.length, 6);
  assert.deepEqual(ls.map((l) => l.level), [2, 0, 1, 0, 0, 0]);
  assert.equal(nextUp(ls)?.area, "environment"); // 0.55 of the way against 0.4
  assert.equal(nextUp(levels({})), null);
});

// ---------- streaks ----------

test("streak counts calendar months in a row; a gap starts again from one", () => {
  const s = streak([d("2026-08-03"), d("2026-08-20"), d("2026-09-01"), d("2026-10-10"), d("2026-11-02")], NOW);
  assert.equal(s.current, 4);
  assert.equal(s.longest, 4);
  const broken = streak([d("2026-03-01"), d("2026-04-01"), d("2026-05-01"), d("2026-07-01")], NOW);
  assert.equal(broken.longest, 3);
  assert.equal(broken.current, 0); // last activity in July, it is November
});

test("a streak stays alive through the current month until it ends", () => {
  assert.equal(streak([d("2026-09-15"), d("2026-10-15")], NOW).current, 2); // nothing yet in November
  assert.equal(streak([d("2026-12-15"), d("2027-01-02")], d("2027-01-05")).current, 2); // across the new year
});

// ---------- buyer badges ----------

test("there are 13 buyer badges and 9 creator badges", () => {
  assert.equal(BUYER_BADGES.length, 13);
  assert.equal(CREATOR_BADGES.length, 9);
  assert.equal(buyerBadges(input()).length, 13);
});

test("a wallet with nothing earns nothing", () => {
  assert.deepEqual(earned(buyerBadges(input())), []);
});

test("first impact and first retire", () => {
  const ev: WalletEvent[] = [
    { kind: "bought", time: d("2026-10-01"), token: "t1", editions: 2 },
    { kind: "retired", time: d("2026-10-05"), token: "t1", editions: 1 },
  ];
  const bs = buyerBadges(input({ holdings: [holding("t1", { editions: 2, retired: 1 })], events: ev, levels: levels({ environment: 0.48 }) }));
  assert.deepEqual(earned(bs), ["first_impact", "first_retire"]);
  assert.deepEqual(bs.find((b) => b.id === "first_impact")?.earnedAt, d("2026-10-01"));
  assert.deepEqual(bs.find((b) => b.id === "first_retire")?.earnedAt, d("2026-10-05"));
});

test("collector 5 needs 5 different tRWI; withdrawn and own tRWI do not count", () => {
  const hs = ["t1", "t2", "t3", "t4"].map((t) => holding(t));
  const four = buyerBadges(input({ holdings: hs }));
  assert.equal(four.find((b) => b.id === "collector_5")?.earned, false);
  assert.equal(four.find((b) => b.id === "collector_5")?.have, 4);
  const withWithdrawn = buyerBadges(input({ holdings: [...hs, holding("t5", { withdrawn: true })] }));
  assert.equal(withWithdrawn.find((b) => b.id === "collector_5")?.earned, false);
  const withOwn = buyerBadges(input({ holdings: [...hs, holding("t5", { own: true })] }));
  assert.equal(withOwn.find((b) => b.id === "collector_5")?.earned, false);
  const five = buyerBadges(input({ holdings: [...hs, holding("t5")] }));
  assert.equal(five.find((b) => b.id === "collector_5")?.earned, true);
  assert.equal(five.find((b) => b.id === "collector_25")?.earned, false);
});

test("three areas and all six follow level 1 in each area", () => {
  const three = buyerBadges(input({ levels: levels({ environment: 1, education: 0.1, health: 0.2 }) }));
  assert.deepEqual(earned(three), ["three_areas"]);
  const six = buyerBadges(input({ levels: levels({ environment: 1, education: 1, health: 1, poverty: 1, social: 1, animal_welfare: 1 }) }));
  assert.deepEqual(earned(six), ["all_six", "three_areas"]);
});

test("early buyer: among the first 10 distinct wallets, repeat purchases count once", () => {
  const others = Array.from({ length: 9 }, (_, i) => `0x${String(i + 1).padStart(40, "a")}`);
  const sales: TokenSales = {
    maxEditions: 100,
    bought: [
      ...others.map((w, i) => ({ wallet: w, editions: 1, time: d(`2026-10-${String(i + 1).padStart(2, "0")}`) })),
      { wallet: others[0], editions: 1, time: d("2026-10-15") },
      { wallet: W, editions: 1, time: d("2026-10-20") },
    ],
  };
  assert.equal(buyerRank(sales, W), 10);
  const bs = buyerBadges(input({ holdings: [holding("t1")], sales: new Map([["t1", sales]]) }));
  assert.equal(bs.find((b) => b.id === "early_buyer")?.earned, true);
  const late: TokenSales = { ...sales, bought: [{ wallet: "0x" + "f".repeat(40), editions: 1, time: d("2026-09-01") }, ...sales.bought] };
  assert.equal(buyerRank(late, W), 11);
  assert.equal(buyerBadges(input({ holdings: [holding("t1")], sales: new Map([["t1", late]]) })).find((b) => b.id === "early_buyer")?.earned, false);
});

test("an early purchase of my own tRWI is no buyer badge", () => {
  const sales: TokenSales = { maxEditions: 10, bought: [{ wallet: W, editions: 10, time: d("2026-10-01") }] };
  const bs = buyerBadges(input({ holdings: [holding("t1", { own: true, editions: 10 })], events: [{ kind: "bought", time: d("2026-10-01"), token: "t1", editions: 10 }], sales: new Map([["t1", sales]]) }));
  assert.deepEqual(earned(bs), []);
});

test("closed it: only the wallet whose purchase reached the last edition", () => {
  const sales: TokenSales = { maxEditions: 5, bought: [{ wallet: C2, editions: 3, time: d("2026-10-01") }, { wallet: W, editions: 2, time: d("2026-10-02") }, { wallet: C2, editions: 1, time: d("2026-10-03") }] };
  assert.deepEqual(boughtLast(sales, W), d("2026-10-02"));
  assert.equal(boughtLast(sales, C2), null);
  const notYet: TokenSales = { maxEditions: 100, bought: [{ wallet: W, editions: 2, time: d("2026-10-02") }] };
  assert.equal(boughtLast(notYet, W), null);
});

test("came back: same creator in two different months, not the same month twice", () => {
  const hs = [holding("t1", { creator: C1 }), holding("t2", { creator: C1 }), holding("t3", { creator: C2 })];
  const sameMonth = buyerBadges(input({ holdings: hs, events: [{ kind: "bought", time: d("2026-10-01"), token: "t1", editions: 1 }, { kind: "bought", time: d("2026-10-25"), token: "t2", editions: 1 }] }));
  assert.equal(sameMonth.find((b) => b.id === "came_back")?.earned, false);
  const otherCreator = buyerBadges(input({ holdings: hs, events: [{ kind: "bought", time: d("2026-10-01"), token: "t1", editions: 1 }, { kind: "bought", time: d("2026-11-02"), token: "t3", editions: 1 }] }));
  assert.equal(otherCreator.find((b) => b.id === "came_back")?.earned, false);
  const back = buyerBadges(input({ holdings: hs, events: [{ kind: "bought", time: d("2026-10-01"), token: "t1", editions: 1 }, { kind: "bought", time: d("2026-11-02"), token: "t2", editions: 1 }] }));
  assert.deepEqual(back.find((b) => b.id === "came_back")?.earnedAt, d("2026-11-02"));
});

test("strong proof needs level 3 or 4, and a withdrawn tRWI does not keep it", () => {
  assert.equal(buyerBadges(input({ holdings: [holding("t1", { proofLevel: "P2" })] })).find((b) => b.id === "strong_proof")?.earned, false);
  assert.equal(buyerBadges(input({ holdings: [holding("t1", { proofLevel: "P3" })] })).find((b) => b.id === "strong_proof")?.earned, true);
  assert.equal(buyerBadges(input({ holdings: [holding("t1", { proofLevel: "P4", withdrawn: true })] })).find((b) => b.id === "strong_proof")?.earned, false);
});

test("streak badges 3, 6, 12 months come from the longest streak", () => {
  const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"].map((m) => ({ kind: "bought" as const, time: d(m + "-10"), token: "t1", editions: 1 }));
  const bs = buyerBadges(input({ holdings: [holding("t1", { editions: 6 })], events: months }));
  assert.equal(bs.find((b) => b.id === "months_3")?.earned, true);
  assert.equal(bs.find((b) => b.id === "months_6")?.earned, true);
  assert.equal(bs.find((b) => b.id === "months_12")?.earned, false);
  assert.deepEqual(bs.find((b) => b.id === "months_3")?.earnedAt, d("2026-03-10"));
  assert.equal(bs.find((b) => b.id === "months_12")?.have, 6);
});

test("a retirement keeps a streak going like a purchase", () => {
  const ev: WalletEvent[] = [
    { kind: "bought", time: d("2026-09-10"), token: "t1", editions: 3 },
    { kind: "retired", time: d("2026-10-10"), token: "t1", editions: 1 },
    { kind: "retired", time: d("2026-11-10"), token: "t1", editions: 1 },
  ];
  assert.equal(buyerBadges(input({ holdings: [holding("t1", { editions: 3, retired: 2 })], events: ev })).find((b) => b.id === "months_3")?.earned, true);
});

// ---------- creator ----------

function cimpact(id: string, over: Partial<CreatorImpact> = {}, imp: Partial<PointsImpact> = {}): CreatorImpact {
  return { id, verifiedAt: d("2026-10-01"), impact: impact(imp), sold: 0, buyers: [], firstSaleAt: null, soldOutAt: null, ...over };
}

test("creator points: score times proof factor per area, v0.1 in its filed area, withdrawn gives zero", () => {
  const { points, started } = creatorPoints([
    cimpact("a", {}, { domainScores: [{ domain: "environment", score: 100 }, { domain: "education", score: 10 }], proofLevel: "P2" }),
    cimpact("b", {}, { methodologyVersion: null, domain: "health", ivValue: 200, domainScores: null, proofLevel: null }),
    cimpact("c", {}, { domainScores: [{ domain: "poverty", score: 500 }], withdrawn: true }),
  ]);
  assert.equal(points.environment, 80);
  assert.equal(points.education, 8);
  assert.equal(points.health, 120); // v0.1: no level, factor 0.6
  assert.equal(points.poverty, 0);
  assert.equal(started.poverty, false);
  const ls = creatorLevels([cimpact("a", {}, { domainScores: [{ domain: "environment", score: 100 }], proofLevel: "P2" })]);
  assert.equal(ls.find((l) => l.area === "environment")?.level, 2);
  assert.equal(ls.find((l) => l.area === "environment")?.toNext, 120);
});

test("creator badges: first impact, first sale, sold out, buyers, proof levels, steady", () => {
  const none = creatorBadges([]);
  assert.deepEqual(earned(none), []);
  const bs = creatorBadges([
    cimpact("a", { verifiedAt: d("2026-02-01"), sold: 100, buyers: Array.from({ length: 10 }, (_, i) => `0x${String(i).padStart(40, "1")}`), firstSaleAt: d("2026-02-10"), soldOutAt: d("2026-03-01") }, { proofLevel: "P3" }),
    cimpact("b", { verifiedAt: d("2026-05-01") }, { proofLevel: "P1" }),
    cimpact("c", { verifiedAt: d("2026-08-01") }, { proofLevel: "P1" }),
  ]);
  assert.deepEqual(earned(bs), ["c_buyers_10", "c_first_impact", "c_first_sale", "c_proof_2", "c_proof_3", "c_sold_out", "c_steady"]);
  assert.deepEqual(bs.find((b) => b.id === "c_steady")?.earnedAt, d("2026-08-01"));
});

test("steady needs three different quarters; two impacts in one quarter count once", () => {
  const bs = creatorBadges([cimpact("a", { verifiedAt: d("2026-01-05") }), cimpact("b", { verifiedAt: d("2026-03-20") }), cimpact("c", { verifiedAt: d("2026-04-02") })]);
  assert.equal(bs.find((b) => b.id === "c_steady")?.earned, false);
  assert.equal(bs.find((b) => b.id === "c_steady")?.have, 2);
});

test("a withdrawn impact earns its creator no badge", () => {
  const bs = creatorBadges([cimpact("a", { sold: 100, firstSaleAt: d("2026-10-02"), soldOutAt: d("2026-10-03") }, { withdrawn: true, proofLevel: "P4" })]);
  assert.deepEqual(earned(bs), []);
});

// ---------- withdrawal sets points to zero ----------

test("withdrawal: the ring of a withdrawn tRWI's area goes back to zero and its share counts for no level", () => {
  // the wallet's only Environment holding is withdrawn: pointsPerEdition gives zero, so the area is not started
  const ls = levels({ environment: 0 });
  assert.equal(ls[0].level, 0);
  const bs = buyerBadges(input({ holdings: [holding("t1", { withdrawn: true, points: pts() })], events: [{ kind: "bought", time: d("2026-10-01"), token: "t1", editions: 1 }], levels: ls }));
  assert.deepEqual(earned(bs), ["first_impact"]); // the first purchase happened; nothing else counts
});

// ---------- impact units ----------

test("share units: one edition of 1200 seedlings is 12 mangroves; units that do not convert are left out", () => {
  const acts = [
    { actionType: "mangroves_planted", quantity: 1200, unit: "seedlings" },
    { actionType: "waste_collected_kg", quantity: 2, unit: "t" },
    { actionType: "students_taught", quantity: 30, unit: "schools" },
    { actionType: "co2_offset_ton", quantity: 5, unit: "t" },
    { actionType: "made_up", quantity: 5, unit: "x" },
  ];
  const one = shareUnits(acts, 1 / 100);
  assert.equal(one.get("mangroves_planted"), 12);
  assert.equal(one.get("waste_collected_kg"), 20);
  assert.equal(one.has("students_taught"), false);
  assert.equal(one.has("co2_offset_ton"), false); // kept aside in this version
  assert.equal(one.has("made_up"), false);
  const totals = sumUnits([one, shareUnits(acts, 5 / 100)]);
  const m = totals.find((t) => t.actionType === "mangroves_planted");
  assert.equal(m?.amount, 72);
  assert.equal(m?.noun, "mangroves");
  assert.equal(totals[0].actionType, "waste_collected_kg"); // 120 kg, largest first
});

test("impact badges in steps 10, 100, 1000; only the next unreached step is listed", () => {
  const bs = impactBadges([{ actionType: "mangroves_planted", amount: 214, noun: "mangroves", domain: "environment" }, { actionType: "waste_collected_kg", amount: 7, noun: "kg of waste", domain: "environment" }]);
  assert.deepEqual(bs.map((b) => [b.name, b.earned]), [["10 mangroves", true], ["100 mangroves", true], ["1,000 mangroves", false], ["10 kg of waste", false]]);
  assert.equal(closestBadge(bs)?.name, "10 kg of waste"); // 7 of 10 beats 214 of 1000
});

// ---------- after a purchase ----------

test("purchase moments: points, a level up, first impact and three areas, without waiting for the record", () => {
  const m = purchaseMoments({
    points: pts({ environment: 2.9, education: 0.5 }),
    perEdition: pts({ environment: 0.24, health: 0.1 }),
    editions: 1,
    trwiCount: 2,
    ownsThisToken: false,
    proofLevel: "P3",
    editionsLeft: 40,
    earned: ["first_impact"],
    own: false,
  });
  assert.deepEqual(m.gained, [{ area: "environment", points: 0.24 }, { area: "health", points: 0.1 }]);
  assert.deepEqual(m.levelUps, [
    { area: "environment", from: 1, to: 2, name: "Sprout" },
    { area: "health", from: 0, to: 1, name: "Seed" },
  ]);
  assert.deepEqual(m.badges.sort(), ["strong_proof", "three_areas"]);
});

test("purchase moments: the last edition closes it; buying my own tRWI changes nothing", () => {
  const base = { points: pts(), perEdition: pts({ environment: 0.3 }), editions: 1, trwiCount: 0, ownsThisToken: false, proofLevel: "P1", earned: [], own: false };
  assert.ok(purchaseMoments({ ...base, editionsLeft: 1 }).badges.includes("closed_it"));
  assert.ok(!purchaseMoments({ ...base, editionsLeft: 2 }).badges.includes("closed_it"));
  assert.deepEqual(purchaseMoments({ ...base, editionsLeft: 1, own: true }), { gained: [], levelUps: [], badges: [] });
});

test("purchase moments of a withdrawn tRWI give no points (pointsPerEdition is zero)", () => {
  const m = purchaseMoments({ points: pts(), perEdition: pts(), editions: 1, trwiCount: 0, ownsThisToken: false, proofLevel: "P2", editionsLeft: null, earned: [], own: false });
  assert.deepEqual(m.gained, []);
  assert.deepEqual(m.levelUps, []);
});
