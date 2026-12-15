// Gamification v1: levels, badges, streaks and impact units (private docs: gamification.md 2.2 to 2.4).
// Fixed rules, no AI, nothing stored: the same purchase record gives the same result. Areas are never added
// together and there is no overall level. Thresholds are a pilot hypothesis (estimate) to calibrate before mainnet.

import type { ImpactDomain } from "./types.ts";
import { areaScores, IMPACT_AREAS, pointsProofFactor, emptyAreaPoints, type AreaPoints, type PointsImpact } from "./points.ts";
import { parseProofLevel } from "./proof.ts";
import { ACTION_WEIGHTS_V02 } from "./tables-v02.ts";
import { normaliseQuantity } from "./units.ts";
import { actionLabel } from "./labels.ts";

export type Side = "buyer" | "creator";

export const LEVEL_NAMES = ["Seed", "Sprout", "Sapling", "Tree", "Grove"] as const;
export type LevelName = (typeof LEVEL_NAMES)[number];

/** Points needed for levels 1 to 5. Level 1 needs the first edition (buyer) or the first verified impact (creator). */
export const LEVEL_THRESHOLDS: Record<Side, readonly [number, number, number, number, number]> = {
  buyer: [0, 3, 15, 60, 250],
  creator: [0, 50, 200, 800, 3000],
};

export interface AreaLevel {
  area: ImpactDomain;
  points: number;
  level: 0 | 1 | 2 | 3 | 4 | 5; // 0 = not started
  name: LevelName | null;
  nextLevel: number | null; // null at level 5
  nextName: LevelName | null;
  toNext: number | null; // points left to the next level
  progress: number; // 0..1, how full the ring is on the way to the next level
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** The level in one area. `started` = the first edition is owned / the first impact is verified in this area. */
export function areaLevel(area: ImpactDomain, points: number, side: Side, started = points > 0): AreaLevel {
  const t = LEVEL_THRESHOLDS[side];
  const p = Math.max(0, Number.isFinite(points) ? points : 0);
  if (!started) {
    return { area, points: p, level: 0, name: null, nextLevel: 1, nextName: LEVEL_NAMES[0], toNext: null, progress: 0 };
  }
  let level = 1;
  for (let i = 1; i < t.length; i++) if (p >= t[i]) level = i + 1;
  const lv = level as AreaLevel["level"];
  if (level === 5) return { area, points: p, level: lv, name: LEVEL_NAMES[4], nextLevel: null, nextName: null, toNext: null, progress: 1 };
  const from = t[level - 1];
  const to = t[level];
  return {
    area,
    points: p,
    level: lv,
    name: LEVEL_NAMES[level - 1],
    nextLevel: level + 1,
    nextName: LEVEL_NAMES[level],
    toNext: round6(to - p),
    progress: Math.min(1, Math.max(0, (p - from) / (to - from))),
  };
}

/** "5.4" for the line "5.4 points to go": one decimal, rounded up so it never reads 0 while points are still missing. */
export function fmtPointsToGo(n: number): string {
  const up = Math.ceil(n * 10 - 1e-9) / 10;
  return up >= 100 ? String(Math.ceil(up)) : up.toFixed(up % 1 === 0 ? 0 : 1);
}

/** "+0.24": points with up to two decimals (0.004 shows as "<0.01"). */
export function fmtPoints(n: number): string {
  if (n > 0 && n < 0.005) return "<0.01";
  return n >= 100 ? String(Math.round(n)) : String(Math.round(n * 100) / 100);
}

/** The ring closest to its next level among started areas ("Next up: Environment level 3"). */
export function nextUp(levels: AreaLevel[]): AreaLevel | null {
  const open = levels.filter((l) => l.level > 0 && l.level < 5);
  if (!open.length) return null;
  return open.reduce((a, b) => (b.progress > a.progress ? b : a));
}

// ---------- Months and streaks ----------

/** Calendar month index (UTC): year * 12 + month. */
export const monthIndex = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();

export interface Streak {
  current: number; // months in a row ending this month or last month; 0 when broken
  longest: number;
  months: number[]; // month indexes with activity, ascending, unique
}

/** Calendar months in a row with at least one activity. A streak still counts while the current month is open. */
export function streak(dates: Date[], now: Date): Streak {
  const months = [...new Set(dates.map(monthIndex))].sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  for (let i = 0; i < months.length; i++) {
    run = i > 0 && months[i] === months[i - 1] + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  const nowM = monthIndex(now);
  const last = months[months.length - 1];
  const current = last === nowM || last === nowM - 1 ? run : 0;
  return { current, longest, months };
}

// ---------- Badges ----------

export type BadgeFamily = "buyer" | "creator" | "impact";

export interface Badge {
  id: string;
  family: BadgeFamily;
  name: string;
  rule: string; // the fixed rule, shown on the badge detail
  icon: string; // name in the site's icon kit
  earned: boolean;
  earnedAt: Date | null; // when it became true, where the record can tell
  have?: number; // progress towards it, for "Closest" lines
  need?: number;
  unit?: string;
}

export interface BuyerHolding {
  token: string; // chainId:tokenContract:tokenId
  creator: string; // payout wallet of the tRWI (lowercase)
  editions: number; // held + retired
  retired: number;
  proofLevel: string | null;
  withdrawn: boolean;
  own: boolean; // the wallet is the creator: counts for nothing
  points: AreaPoints;
}

export interface WalletEvent {
  kind: "bought" | "retired";
  time: Date;
  token: string;
  editions: number;
}

/** Every purchase of one tRWI, in chain order: needed for "Early buyer" and "Closed it". */
export interface TokenSales {
  maxEditions: number;
  bought: { wallet: string; editions: number; time: Date }[];
}

export interface BuyerBadgeInput {
  wallet: string;
  holdings: BuyerHolding[];
  events: WalletEvent[]; // this wallet's own purchases (as recipient) and retirements
  sales: Map<string, TokenSales>;
  levels: AreaLevel[];
  now: Date;
}

export const EARLY_BUYER_WALLETS = 10;

/** Position (1-based) of the wallet among the distinct wallets that bought this tRWI, or null. */
export function buyerRank(sales: TokenSales, wallet: string): number | null {
  const w = wallet.toLowerCase();
  const seen: string[] = [];
  for (const b of sales.bought) {
    const x = b.wallet.toLowerCase();
    if (!seen.includes(x)) seen.push(x);
    if (x === w) return seen.length;
  }
  return null;
}

/** When this wallet bought the last available edition of the tRWI, or null. */
export function boughtLast(sales: TokenSales, wallet: string): Date | null {
  const w = wallet.toLowerCase();
  let sold = 0;
  for (const b of sales.bought) {
    const before = sold;
    sold += b.editions;
    if (before < sales.maxEditions && sold >= sales.maxEditions) return b.wallet.toLowerCase() === w ? b.time : null;
  }
  return null;
}

const minDate = (ds: (Date | null | undefined)[]) => {
  const xs = ds.filter((d): d is Date => d instanceof Date);
  return xs.length ? new Date(Math.min(...xs.map((d) => d.getTime()))) : null;
};

/** The date on which the n-th distinct item appeared in a time-ordered list, or null. */
function nthDistinctAt(items: { key: string; time: Date }[], n: number): Date | null {
  const seen = new Set<string>();
  for (const it of [...items].sort((a, b) => a.time.getTime() - b.time.getTime())) {
    seen.add(it.key);
    if (seen.size >= n) return it.time;
  }
  return null;
}

const B = (id: string, family: BadgeFamily, name: string, rule: string, icon: string) => ({ id, family, name, rule, icon });

export const BUYER_BADGES = [
  B("first_impact", "buyer", "First impact", "Your first purchase", "store"),
  B("first_retire", "buyer", "First retire", "Your first edition retired in your name", "seal"),
  B("collector_5", "buyer", "Collector 5", "Editions of 5 different tRWI", "grid"),
  B("collector_25", "buyer", "Collector 25", "Editions of 25 different tRWI", "grid"),
  B("three_areas", "buyer", "Three areas", "Level 1 or higher in 3 impact areas", "globe"),
  B("all_six", "buyer", "All six", "Level 1 or higher in all 6 impact areas", "star"),
  B("early_buyer", "buyer", "Early buyer", "Among the first 10 wallets to buy a tRWI", "flag"),
  B("closed_it", "buyer", "Closed it", "Bought the last available edition of a tRWI", "check"),
  B("came_back", "buyer", "Came back", "Bought from the same impact creator in two different months", "undo"),
  B("strong_proof", "buyer", "Strong proof", "Own an edition at proof level 3 or 4", "shield"),
  B("months_3", "buyer", "3 months", "3 calendar months in a row with a purchase or a retirement", "calendar"),
  B("months_6", "buyer", "6 months", "6 calendar months in a row with a purchase or a retirement", "calendar"),
  B("months_12", "buyer", "12 months", "12 calendar months in a row with a purchase or a retirement", "calendar"),
] as const;

export const CREATOR_BADGES = [
  B("c_first_impact", "creator", "First impact", "Your first impact verified and listed", "sprout"),
  B("c_first_sale", "creator", "First sale", "Your first edition sold", "wallet"),
  B("c_sold_out", "creator", "Sold out", "All editions of one tRWI sold", "check"),
  B("c_buyers_10", "creator", "10 buyers", "10 different buyer wallets across your tRWI", "users"),
  B("c_buyers_50", "creator", "50 buyers", "50 different buyer wallets across your tRWI", "users"),
  B("c_proof_2", "creator", "Proof 2", "An impact verified at proof level 2 or higher", "camera"),
  B("c_proof_3", "creator", "Proof 3", "An impact verified at proof level 3 or higher", "users"),
  B("c_proof_4", "creator", "Proof 4", "An impact verified at proof level 4", "ruler"),
  B("c_steady", "creator", "Steady", "Impacts verified in three different quarters", "calendar"),
] as const;

function badge(def: (typeof BUYER_BADGES)[number] | (typeof CREATOR_BADGES)[number], earned: boolean, earnedAt: Date | null, extra: Partial<Badge> = {}): Badge {
  return { ...def, earned, earnedAt: earned ? earnedAt : null, ...extra };
}

/** Month in which a run of `n` months in a row was first completed (its last month's first activity), or null. */
function streakReachedAt(dates: Date[], n: number): Date | null {
  const sorted = [...dates].sort((a, b) => a.getTime() - b.getTime());
  const firstOfMonth = new Map<number, Date>();
  for (const d of sorted) if (!firstOfMonth.has(monthIndex(d))) firstOfMonth.set(monthIndex(d), d);
  const months = [...firstOfMonth.keys()].sort((a, b) => a - b);
  let run = 0;
  for (let i = 0; i < months.length; i++) {
    run = i > 0 && months[i] === months[i - 1] + 1 ? run + 1 : 1;
    if (run >= n) return firstOfMonth.get(months[i])!;
  }
  return null;
}

/** The 13 buyer badges. A creator's own tRWI and withdrawn tRWI count for nothing (first purchase dates stay). */
export function buyerBadges(input: BuyerBadgeInput): Badge[] {
  const w = input.wallet.toLowerCase();
  const own = new Set(input.holdings.filter((h) => h.own).map((h) => h.token));
  const counted = input.holdings.filter((h) => !h.own && !h.withdrawn && h.editions > 0);
  const countedTokens = new Set(counted.map((h) => h.token));
  const events = input.events.filter((e) => !own.has(e.token)).sort((a, b) => a.time.getTime() - b.time.getTime());
  const bought = events.filter((e) => e.kind === "bought");
  const retired = events.filter((e) => e.kind === "retired");
  const creatorOf = new Map(input.holdings.map((h) => [h.token, h.creator.toLowerCase()]));

  const firstBuy = bought[0]?.time ?? null;
  const firstRetire = retired[0]?.time ?? null;
  const hasRetired = retired.length > 0 || counted.some((h) => h.retired > 0);

  const collectorEvents = bought.filter((e) => countedTokens.has(e.token)).map((e) => ({ key: e.token, time: e.time }));
  const distinct = countedTokens.size;

  const opened = input.levels.filter((l) => l.level >= 1).length;

  let early: Date | null = null;
  let closed: Date | null = null;
  for (const [token, s] of input.sales) {
    if (own.has(token)) continue;
    const rank = buyerRank(s, w);
    if (rank !== null && rank <= EARLY_BUYER_WALLETS) {
      const mine = s.bought.find((b) => b.wallet.toLowerCase() === w);
      early = minDate([early, mine?.time]);
    }
    closed = minDate([closed, boughtLast(s, w)]);
  }

  // Came back: purchases from one creator in two different calendar months.
  let cameBack: Date | null = null;
  const monthsByCreator = new Map<string, Set<number>>();
  for (const e of bought) {
    const c = creatorOf.get(e.token);
    if (!c) continue;
    const set = monthsByCreator.get(c) ?? new Set<number>();
    if (set.size >= 1 && !set.has(monthIndex(e.time))) cameBack = minDate([cameBack, e.time]);
    set.add(monthIndex(e.time));
    monthsByCreator.set(c, set);
  }

  const strong = counted.some((h) => {
    const p = parseProofLevel(h.proofLevel);
    return p === "P3" || p === "P4";
  });
  const strongAt = strong
    ? minDate(bought.filter((e) => counted.some((h) => h.token === e.token && ["P3", "P4"].includes(parseProofLevel(h.proofLevel) ?? ""))).map((e) => e.time))
    : null;

  const activity = events.map((e) => e.time);
  const st = streak(activity, input.now);

  const [bFirst, bRetire, bC5, bC25, bThree, bSix, bEarly, bClosed, bBack, bStrong, bM3, bM6, bM12] = BUYER_BADGES;
  return [
    badge(bFirst, firstBuy !== null || counted.length > 0, firstBuy),
    badge(bRetire, hasRetired, firstRetire),
    badge(bC5, distinct >= 5, nthDistinctAt(collectorEvents, 5), { have: Math.min(distinct, 5), need: 5, unit: "tRWI" }),
    badge(bC25, distinct >= 25, nthDistinctAt(collectorEvents, 25), { have: Math.min(distinct, 25), need: 25, unit: "tRWI" }),
    badge(bThree, opened >= 3, null, { have: Math.min(opened, 3), need: 3, unit: "areas" }),
    badge(bSix, opened >= 6, null, { have: opened, need: 6, unit: "areas" }),
    badge(bEarly, early !== null, early),
    badge(bClosed, closed !== null, closed),
    badge(bBack, cameBack !== null, cameBack),
    badge(bStrong, strong, strongAt),
    badge(bM3, st.longest >= 3, streakReachedAt(activity, 3), { have: Math.min(st.longest, 3), need: 3, unit: "months" }),
    badge(bM6, st.longest >= 6, streakReachedAt(activity, 6), { have: Math.min(st.longest, 6), need: 6, unit: "months" }),
    badge(bM12, st.longest >= 12, streakReachedAt(activity, 12), { have: Math.min(st.longest, 12), need: 12, unit: "months" }),
  ];
}

// ---------- Creator side ----------

export interface CreatorImpact {
  id: string;
  verifiedAt: Date; // when it was verified and listed
  impact: PointsImpact; // withdrawn = counts for nothing
  sold: number; // editions sold
  buyers: string[]; // distinct buyer wallets (the creator's own wallets already removed)
  firstSaleAt: Date | null;
  soldOutAt: Date | null;
}

/** A creator's points per area: score of every verified, listed, not withdrawn impact times its proof factor. */
export function creatorPoints(impacts: CreatorImpact[]): { points: AreaPoints; started: Record<ImpactDomain, boolean> } {
  const points = emptyAreaPoints();
  const started = Object.fromEntries(IMPACT_AREAS.map((a) => [a, false])) as Record<ImpactDomain, boolean>;
  for (const c of impacts) {
    if (c.impact.withdrawn) continue;
    const f = pointsProofFactor(c.impact);
    for (const [area, score] of Object.entries(areaScores(c.impact)) as [ImpactDomain, number][]) {
      points[area] = round6(points[area] + score * f);
      started[area] = true;
    }
  }
  return { points, started };
}

export function creatorLevels(impacts: CreatorImpact[]): AreaLevel[] {
  const { points, started } = creatorPoints(impacts);
  return IMPACT_AREAS.map((a) => areaLevel(a, points[a], "creator", started[a]));
}

const quarterIndex = (d: Date) => d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3);
const PROOF_RANK: Record<string, number> = { P1: 1, P2: 2, P3: 3, P4: 4 };

/** The 9 creator badges. Withdrawn impacts count for nothing. */
export function creatorBadges(impacts: CreatorImpact[]): Badge[] {
  const live = impacts.filter((c) => !c.impact.withdrawn).sort((a, b) => a.verifiedAt.getTime() - b.verifiedAt.getTime());
  const buyers = new Set(live.flatMap((c) => c.buyers.map((b) => b.toLowerCase())));
  const proofAt = (min: number) => minDate(live.filter((c) => (PROOF_RANK[parseProofLevel(c.impact.proofLevel) ?? ""] ?? 0) >= min).map((c) => c.verifiedAt));
  const quarters = [...new Set(live.map((c) => quarterIndex(c.verifiedAt)))];
  const steadyAt = quarters.length >= 3 ? nthDistinctAt(live.map((c) => ({ key: String(quarterIndex(c.verifiedAt)), time: c.verifiedAt })), 3) : null;
  const [cFirst, cSale, cSold, c10, c50, cP2, cP3, cP4, cSteady] = CREATOR_BADGES;
  const p2 = proofAt(2);
  const p3 = proofAt(3);
  const p4 = proofAt(4);
  const firstSale = minDate(live.map((c) => c.firstSaleAt));
  const soldOut = minDate(live.map((c) => c.soldOutAt));
  return [
    badge(cFirst, live.length > 0, live[0]?.verifiedAt ?? null),
    badge(cSale, live.some((c) => c.sold > 0), firstSale),
    badge(cSold, live.some((c) => c.impact.maxEditions > 0 && c.sold >= c.impact.maxEditions), soldOut),
    badge(c10, buyers.size >= 10, null, { have: Math.min(buyers.size, 10), need: 10, unit: "buyers" }),
    badge(c50, buyers.size >= 50, null, { have: Math.min(buyers.size, 50), need: 50, unit: "buyers" }),
    badge(cP2, p2 !== null, p2),
    badge(cP3, p3 !== null, p3),
    badge(cP4, p4 !== null, p4),
    badge(cSteady, quarters.length >= 3, steadyAt, { have: Math.min(quarters.length, 3), need: 3, unit: "quarters" }),
  ];
}

// ---------- Impact units and impact badges ----------

/** Display nouns for the most common actions; others read "<unit>, <action label>". */
const UNIT_NOUNS: Record<string, string> = {
  mangroves_planted: "mangroves",
  trees_planted: "trees",
  coral_planted: "coral fragments",
  waste_collected_kg: "kg of waste",
  plastic_recycled_kg: "kg of plastic recycled",
  students_taught: "students",
  animals_rescued: "animals rescued",
  animals_sterilized: "animals sterilised",
  animals_treated: "animals treated",
  animals_adopted: "animals adopted",
  wildlife_released: "animals released",
  teachers_trained: "teachers trained",
  books_distributed: "books",
  meals_provided: "meals",
  volunteers_mobilized: "volunteers",
  hectares_restored: "hectares restored",
  patients_treated: "patients",
  vaccinations_administered: "vaccinations",
};

export const IMPACT_BADGE_STEPS = [10, 100, 1000] as const;

export function unitNoun(actionType: string): string {
  const w = ACTION_WEIGHTS_V02[actionType];
  return UNIT_NOUNS[actionType] ?? (w ? `${w.inputUnit}, ${actionLabel(actionType).toLowerCase()}` : actionLabel(actionType).toLowerCase());
}

export interface UnitTotal {
  actionType: string;
  amount: number;
  noun: string;
  domain: ImpactDomain | null;
}

/**
 * Physical units of the impact behind a share of a tRWI, per kind of action: 100 editions of "1200 mangroves"
 * is 1200, one edition is 12. A quantity whose unit does not convert to the action's input unit is left out.
 */
export function shareUnits(actions: unknown, share: number): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(actions) || !(share > 0)) return out;
  for (const a of actions as { actionType?: unknown; quantity?: unknown; unit?: unknown }[]) {
    const type = typeof a?.actionType === "string" ? a.actionType : null;
    const q = Number(a?.quantity);
    if (!type || !Number.isFinite(q) || q <= 0) continue;
    const w = ACTION_WEIGHTS_V02[type];
    if (!w || w.parked) continue; // kept aside in this methodology version
    const n = normaliseQuantity(q, typeof a.unit === "string" ? a.unit : "", w.inputUnit);
    if (n === null) continue;
    out.set(type, (out.get(type) ?? 0) + n * share);
  }
  return out;
}

export function sumUnits(parts: Map<string, number>[]): UnitTotal[] {
  const total = new Map<string, number>();
  for (const p of parts) for (const [k, v] of p) total.set(k, (total.get(k) ?? 0) + v);
  return [...total]
    .map(([actionType, amount]) => ({ actionType, amount: round6(amount), noun: unitNoun(actionType), domain: (ACTION_WEIGHTS_V02[actionType]?.domain as ImpactDomain) ?? null }))
    .filter((u) => u.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

/** Impact badges: one per kind of action in three steps (10, 100, 1000 units). Steps are an estimate for every unit. */
export function impactBadges(units: UnitTotal[]): Badge[] {
  const out: Badge[] = [];
  for (const u of units) {
    for (const step of IMPACT_BADGE_STEPS) {
      out.push({
        id: `impact_${u.actionType}_${step}`,
        family: "impact",
        name: `${step.toLocaleString("en-US")} ${u.noun}`,
        rule: `${step.toLocaleString("en-US")} ${u.noun} in your share`,
        icon: u.domain ?? "leaf",
        earned: u.amount >= step,
        earnedAt: null,
        have: Math.min(u.amount, step),
        need: step,
        unit: u.noun,
      });
      if (u.amount < step) break; // only the next step not yet reached is shown
    }
  }
  return out;
}

/** The unearned badge closest to being earned, among badges that have a measurable distance. */
export function closestBadge(badges: Badge[]): Badge | null {
  const open = badges.filter((b) => !b.earned && b.need && b.have !== undefined && b.have > 0);
  if (!open.length) return null;
  return open.reduce((a, b) => (b.have! / b.need! > a.have! / a.need! ? b : a));
}

// ---------- After a purchase ----------

export interface PurchaseMomentInput {
  points: AreaPoints; // before the purchase
  perEdition: AreaPoints; // pointsPerEdition of the tRWI being bought
  editions: number;
  trwiCount: number; // different tRWI owned before
  ownsThisToken: boolean;
  proofLevel: string | null;
  editionsLeft: number | null; // left on sale before this purchase
  earned: string[]; // ids of buyer badges already earned
  own: boolean; // the buyer is the creator: nothing changes
}

export interface PurchaseMoments {
  gained: { area: ImpactDomain; points: number }[];
  levelUps: { area: ImpactDomain; from: number; to: number; name: LevelName }[];
  badges: string[]; // ids of buyer badges this purchase brings
}

/**
 * What a purchase changes, worked out in the browser right after the transaction, without waiting for the
 * purchase record (1 to 2 minutes behind). Badges that need other buyers' history ("Early buyer") are left
 * to the record.
 */
export function purchaseMoments(i: PurchaseMomentInput): PurchaseMoments {
  const none: PurchaseMoments = { gained: [], levelUps: [], badges: [] };
  if (i.own || !(i.editions > 0)) return none;
  const gained: PurchaseMoments["gained"] = [];
  const levelUps: PurchaseMoments["levelUps"] = [];
  const after = emptyAreaPoints();
  for (const a of IMPACT_AREAS) {
    const add = round6(i.perEdition[a] * i.editions);
    after[a] = round6(i.points[a] + add);
    if (add > 0) gained.push({ area: a, points: add });
    const from = areaLevel(a, i.points[a], "buyer").level;
    const to = areaLevel(a, after[a], "buyer");
    if (to.level > from) levelUps.push({ area: a, from, to: to.level, name: to.name! });
  }
  const had = new Set(i.earned);
  const badges: string[] = [];
  const add = (id: string, cond: boolean) => {
    if (cond && !had.has(id)) badges.push(id);
  };
  const count = i.trwiCount + (i.ownsThisToken || !gained.length ? 0 : 1);
  const openedBefore = IMPACT_AREAS.filter((a) => i.points[a] > 0).length;
  const openedAfter = IMPACT_AREAS.filter((a) => after[a] > 0).length;
  const p = parseProofLevel(i.proofLevel);
  add("first_impact", true);
  add("collector_5", count >= 5);
  add("collector_25", count >= 25);
  add("three_areas", openedAfter >= 3 && openedBefore < 3);
  add("all_six", openedAfter >= 6);
  add("strong_proof", (p === "P3" || p === "P4") && gained.length > 0);
  add("closed_it", i.editionsLeft !== null && i.editionsLeft > 0 && i.editions >= i.editionsLeft);
  return { gained, levelUps, badges };
}
