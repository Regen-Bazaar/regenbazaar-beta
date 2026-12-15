// Levels, badges, streaks and impact units of one wallet, as a buyer and as a creator (gamification v1).
// Reads only our own tables (purchase record + impacts); the rules are the pure functions in @rb/impact-engine.
import { and, asc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { editionEvents, holdings, impactSubmissions, listings, organizations } from "@rb/db/schema";
import type { DB } from "@rb/db";
import {
  IMPACT_AREAS,
  areaLevel,
  buyerBadges,
  closestBadge,
  creatorBadges,
  creatorLevels,
  creatorPoints,
  emptyAreaPoints,
  impactBadges,
  nextUp,
  shareUnits,
  streak,
  sumUnits,
  type AreaLevel,
  type AreaPoints,
  type Badge,
  type CreatorImpact,
  type Streak,
  type TokenSales,
  type UnitTotal,
  type WalletEvent,
} from "@rb/impact-engine";
import { normalizeWallet, purchaseHistory, recordStatus, walletHoldings, type HoldingRow } from "./read";
import { tokenGeneration } from "./contracts";
import { listingChainScope } from "../network-scope";
import { mainnetChainIds } from "../networks";
import { notHidden } from "../hidden-impacts";

const tokenKey = (chainId: number, tokenContract: string, tokenId: string) => `${chainId}:${tokenContract.toLowerCase()}:${tokenId}`;

/** Every purchase of the given tokens, in chain order. */
async function salesOf(db: DB, tokens: { chainId: number; tokenContract: string; tokenId: string }[]): Promise<Map<string, { wallet: string; editions: number; time: Date }[]>> {
  const out = new Map<string, { wallet: string; editions: number; time: Date }[]>();
  if (!tokens.length) return out;
  const rows = await db
    .select({ chainId: editionEvents.chainId, tokenContract: editionEvents.tokenContract, tokenId: editionEvents.tokenId, wallet: editionEvents.wallet, amount: editionEvents.amount, time: editionEvents.blockTime })
    .from(editionEvents)
    .where(and(eq(editionEvents.kind, "bought"), or(...tokens.map((t) => and(eq(editionEvents.chainId, t.chainId), eq(editionEvents.tokenContract, t.tokenContract.toLowerCase()), eq(editionEvents.tokenId, t.tokenId))))))
    .orderBy(asc(editionEvents.blockNumber), asc(editionEvents.logIndex), asc(editionEvents.batchIndex));
  for (const r of rows) {
    if (!r.wallet) continue;
    const k = tokenKey(r.chainId, r.tokenContract, String(r.tokenId));
    out.set(k, [...(out.get(k) ?? []), { wallet: r.wallet.toLowerCase(), editions: Number(r.amount), time: r.time }]);
  }
  return out;
}

export interface BuyerProgress {
  wallet: string;
  points: AreaPoints;
  levels: AreaLevel[];
  nextUp: AreaLevel | null;
  areasOpened: number;
  trwiCount: number;
  editionsHeld: number;
  editionsRetired: number;
  badges: Badge[]; // the 13 buyer badges
  impactBadges: Badge[];
  closest: Badge | null;
  units: UnitTotal[]; // physical units of the wallet's share, per kind of action
  streak: Streak;
  holdings: HoldingRow[];
  unitsByToken: Record<string, UnitTotal[]>; // units of the wallet's share of each tRWI (key chainId:contract:tokenId)
  lastBought: Record<string, Date>; // last purchase of each tRWI by this wallet
  updatedAt: Date | null;
}

export const BETA_PIONEER_ID = "beta_pioneer";

/**
 * The one badge that carries over from the test networks (gamification question 1, default): a wallet that bought, held
 * or listed anything there while the site was in beta. Shown on a main network, where points start at zero.
 */
export async function betaPioneerBadge(db: DB, wallet: string, chainId: number | undefined): Promise<Badge | null> {
  if (chainId === undefined || !mainnetChainIds().includes(chainId)) return null; // on the test networks the whole beta is visible
  const w = normalizeWallet(wallet);
  const [ev] = await db
    .select({ at: sql<Date | null>`min(${editionEvents.blockTime})` })
    .from(editionEvents)
    .where(and(or(eq(editionEvents.wallet, w), eq(editionEvents.toAddress, w)), notInArray(editionEvents.chainId, mainnetChainIds())));
  const [ho] = await db
    .select({ at: sql<Date | null>`min(${holdings.updatedAt})` })
    .from(holdings)
    .where(and(eq(holdings.wallet, w), notInArray(holdings.chainId, mainnetChainIds())));
  const [li] = await db
    .select({ at: sql<Date | null>`min(${listings.createdAt})` })
    .from(listings)
    .where(and(sql`lower(${listings.beneficiary}) = ${w}`, notInArray(listings.chainId, mainnetChainIds())));
  const times = [ev?.at, ho?.at, li?.at].filter((x): x is Date => !!x).map((x) => new Date(x));
  if (!times.length) return null;
  return {
    id: BETA_PIONEER_ID,
    family: "buyer",
    name: "Beta pioneer",
    rule: "Took part while Regen Bazaar was in beta, on the test networks",
    icon: "star",
    earned: true,
    earnedAt: new Date(Math.min(...times.map((t) => t.getTime()))),
  };
}

/** Everything "My impact" shows for one wallet. Own tRWI and withdrawn tRWI give no points and no badges. */
export async function buyerProgress(db: DB, wallet: string, now = new Date(), opts: { chainId?: number } = {}): Promise<BuyerProgress> {
  const w = normalizeWallet(wallet);
  const holdings = await walletHoldings(db, w, { chainId: opts.chainId });
  const history = await purchaseHistory(db, w, { limit: 1000, chainId: opts.chainId });
  const counted = holdings.filter((h) => !h.ownImpact);

  const points = emptyAreaPoints();
  for (const h of counted) for (const a of IMPACT_AREAS) points[a] += h.points[a];
  for (const a of IMPACT_AREAS) points[a] = Math.round(points[a] * 1e6) / 1e6;
  const levels = IMPACT_AREAS.map((a) => areaLevel(a, points[a], "buyer"));

  const sales = await salesOf(db, counted);
  const tokenSales = new Map<string, TokenSales>();
  for (const h of counted) {
    const k = tokenKey(h.chainId, h.tokenContract, h.tokenId);
    tokenSales.set(k, { maxEditions: h.maxEditions ?? 0, bought: sales.get(k) ?? [] });
  }
  const events: WalletEvent[] = history.map((e) => ({ kind: e.kind, time: e.date, token: tokenKey(e.chainId, e.tokenContract, e.tokenId), editions: e.editions }));
  const pioneer = await betaPioneerBadge(db, w, opts.chainId);
  const badges = buyerBadges({
    wallet: w,
    holdings: holdings.map((h) => ({
      token: tokenKey(h.chainId, h.tokenContract, h.tokenId),
      creator: h.creatorWallet ?? "",
      editions: h.editionsHeld + h.editionsRetired,
      retired: h.editionsRetired,
      proofLevel: h.proofLevel,
      withdrawn: h.withdrawn,
      own: h.ownImpact,
      points: h.points,
    })),
    events,
    sales: tokenSales,
    levels,
    now,
  });
  const unitsByToken: Record<string, UnitTotal[]> = {};
  const parts: Map<string, number>[] = [];
  for (const h of counted) {
    if (h.withdrawn || !h.maxEditions) continue;
    const part = shareUnits(h.actions, (h.editionsHeld + h.editionsRetired) / h.maxEditions);
    parts.push(part);
    unitsByToken[tokenKey(h.chainId, h.tokenContract, h.tokenId)] = sumUnits([part]);
  }
  const units = sumUnits(parts);
  const lastBought: Record<string, Date> = {};
  for (const e of events) if (e.kind === "bought" && !(e.token in lastBought)) lastBought[e.token] = e.time; // history is newest first
  const iBadges = impactBadges(units);
  const live = counted.filter((h) => !h.withdrawn);
  return {
    wallet: w,
    points,
    levels,
    nextUp: nextUp(levels),
    areasOpened: levels.filter((l) => l.level > 0).length,
    trwiCount: live.length,
    editionsHeld: live.reduce((n, h) => n + h.editionsHeld, 0),
    editionsRetired: counted.reduce((n, h) => n + h.editionsRetired, 0),
    badges: pioneer ? [...badges, pioneer] : badges,
    impactBadges: iBadges,
    closest: closestBadge([...badges, ...iBadges]),
    units,
    streak: streak(events.filter((e) => !holdings.find((h) => h.ownImpact && tokenKey(h.chainId, h.tokenContract, h.tokenId) === e.token)).map((e) => e.time), now),
    holdings,
    unitsByToken,
    lastBought,
    updatedAt: (await recordStatus(db)).updatedAt,
  };
}

export interface CreatorListing {
  listingId: string;
  submissionId: string;
  chainId: number;
  tokenId: string;
  title: string;
  maxEditions: number;
  sold: number;
  buyers: number;
  withdrawn: boolean;
  active: boolean;
  proofLevel: string | null;
  createdAt: Date;
}

export interface CreatorProgress {
  wallet: string;
  points: AreaPoints;
  levels: AreaLevel[];
  nextUp: AreaLevel | null;
  badges: Badge[]; // the 9 creator badges
  impactBadges: Badge[];
  units: UnitTotal[]; // what the creator delivered, per kind of action
  verifiedImpacts: number;
  buyers: number;
  listings: CreatorListing[];
  updatedAt: Date | null;
}

/**
 * THE count of a creator's verified impacts: impacts a validator verified (verified or tokenized) that are listed and
 * not withdrawn, per payout wallet (lower case). `chainId` narrows it to one network; without it every test network counts (never a main network).
 * The ranks board, the impact page's creator block and the creator profile all read this one function.
 */
export async function verifiedImpactCounts(db: DB, opts: { chainId?: number; wallet?: string } = {}): Promise<Map<string, number>> {
  const rows = await db
    .select({ wallet: sql<string>`lower(${listings.beneficiary})`, n: sql<number>`count(distinct ${listings.submissionId})::int` })
    .from(listings)
    .innerJoin(impactSubmissions, eq(listings.submissionId, impactSubmissions.id))
    .where(
      and(
        isNull(listings.withdrawnAt),
        inArray(impactSubmissions.status, ["verified", "tokenized"]),
        notHidden(),
        listingChainScope(opts.chainId),
        opts.wallet ? sql`lower(${listings.beneficiary}) = ${normalizeWallet(opts.wallet)}` : undefined,
      ),
    )
    .groupBy(sql`lower(${listings.beneficiary})`);
  return new Map(rows.map((r) => [r.wallet, r.n]));
}

export async function verifiedImpactCount(db: DB, wallet: string, chainId?: number): Promise<number> {
  return (await verifiedImpactCounts(db, { chainId, wallet })).get(normalizeWallet(wallet)) ?? 0;
}

/** A creator's levels and badges: impacts listed with this payout wallet, sales from the purchase record. With `chainId`: that network only. */
export async function creatorProgress(db: DB, wallet: string, opts: { chainId?: number } = {}): Promise<CreatorProgress> {
  const w = normalizeWallet(wallet);
  const rows = await db
    .select({
      listingId: listings.id,
      chainId: listings.chainId,
      tokenId: listings.tokenId,
      generation: listings.contractGeneration,
      maxEditions: listings.maxEditions,
      beneficiary: listings.beneficiary,
      withdrawnAt: listings.withdrawnAt,
      active: listings.active,
      createdAt: listings.createdAt,
      submissionId: impactSubmissions.id,
      title: impactSubmissions.title,
      domain: impactSubmissions.domain,
      ivValue: impactSubmissions.ivValue,
      methodologyVersion: impactSubmissions.methodologyVersion,
      domainScores: impactSubmissions.domainScores,
      proofLevel: impactSubmissions.proofLevel,
      actions: impactSubmissions.extractedActions,
      orgWallet: organizations.walletAddress,
    })
    .from(listings)
    .innerJoin(impactSubmissions, eq(listings.submissionId, impactSubmissions.id))
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .where(and(sql`lower(${listings.beneficiary}) = ${w}`, notHidden(), listingChainScope(opts.chainId)));

  // Sales: purchases of each listing's token on the contract generation it is sold on.
  const all = rows.length
    ? await db
        .select({ chainId: editionEvents.chainId, tokenContract: editionEvents.tokenContract, tokenId: editionEvents.tokenId, wallet: editionEvents.wallet, amount: editionEvents.amount, time: editionEvents.blockTime })
        .from(editionEvents)
        .where(and(eq(editionEvents.kind, "bought"), or(...rows.map((r) => and(eq(editionEvents.chainId, r.chainId), eq(editionEvents.tokenId, String(r.tokenId)))))))
        .orderBy(asc(editionEvents.blockNumber), asc(editionEvents.logIndex), asc(editionEvents.batchIndex))
    : [];

  const impacts: CreatorImpact[] = [];
  const out: CreatorListing[] = [];
  const unitParts: Map<string, number>[] = [];
  for (const r of rows) {
    const mine = [r.beneficiary.toLowerCase(), r.orgWallet.toLowerCase()];
    const sales = all.filter((e) => e.chainId === r.chainId && String(e.tokenId) === String(r.tokenId) && tokenGeneration(e.chainId, e.tokenContract) === r.generation);
    let sold = 0;
    let soldOutAt: Date | null = null;
    for (const s of sales) {
      sold += Number(s.amount);
      if (!soldOutAt && sold >= r.maxEditions) soldOutAt = s.time;
    }
    const buyers = [...new Set(sales.map((s) => s.wallet?.toLowerCase()).filter((x): x is string => !!x && !mine.includes(x)))];
    const withdrawn = r.withdrawnAt != null;
    impacts.push({
      id: r.listingId,
      verifiedAt: r.createdAt,
      impact: {
        methodologyVersion: r.methodologyVersion,
        domain: r.domain,
        ivValue: Number(r.ivValue ?? 0) || 0,
        domainScores: r.domainScores,
        proofLevel: r.proofLevel,
        maxEditions: r.maxEditions,
        withdrawn,
        creatorWallets: mine,
      },
      sold,
      buyers,
      firstSaleAt: sales[0]?.time ?? null,
      soldOutAt,
    });
    if (!withdrawn) unitParts.push(shareUnits(r.actions, 1));
    out.push({ listingId: r.listingId, submissionId: r.submissionId, chainId: r.chainId, tokenId: String(r.tokenId), title: r.title, maxEditions: r.maxEditions, sold, buyers: buyers.length, withdrawn, active: r.active, proofLevel: r.proofLevel, createdAt: r.createdAt });
  }
  const levels = creatorLevels(impacts);
  const units = sumUnits(unitParts);
  return {
    wallet: w,
    points: creatorPoints(impacts).points,
    levels,
    nextUp: nextUp(levels),
    badges: [...creatorBadges(impacts), ...[await betaPioneerBadge(db, w, opts.chainId)].filter((b): b is Badge => b !== null)],
    impactBadges: impactBadges(units),
    units,
    verifiedImpacts: await verifiedImpactCount(db, w, opts.chainId),
    buyers: new Set(impacts.filter((i) => !i.impact.withdrawn).flatMap((i) => i.buyers)).size,
    listings: out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    updatedAt: (await recordStatus(db)).updatedAt,
  };
}
