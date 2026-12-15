// Boards per impact area (gamification 2.5). There is no overall board: areas are never added together.
// Creators are public; buyers are listed only after they join. Nothing here returns a wallet address: a board row
// carries a name and a profile link.
import { and, eq } from "drizzle-orm";
import { buyerProfiles, impactSubmissions, listings, organizations } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { IMPACT_AREAS, areaLevel, creatorLevels, type AreaLevel, type CreatorImpact, type ImpactDomain } from "@rb/impact-engine";
import { walletHoldings } from "./purchase-record/read";
import { verifiedImpactCounts } from "./purchase-record/progress";
import { listingChainScope } from "./network-scope";
import { notHidden } from "./hidden-impacts";

export interface CreatorBoardRow {
  slug: string; // public profile: /creator/<slug>
  name: string;
  verifiedOrg: boolean;
  points: number;
  level: AreaLevel;
  impacts: number; // the creator's verified impacts on this network: the one count of verifiedImpactCounts
}

/** Creators of one area, most points first. A creator is the organisation behind a payout wallet. */
export async function creatorsBoard(db: DB, area: ImpactDomain, opts: { limit?: number; chainId?: number } = {}): Promise<CreatorBoardRow[]> {
  const counts = await verifiedImpactCounts(db, { chainId: opts.chainId });
  const rows = await db
    .select({
      listingId: listings.id,
      maxEditions: listings.maxEditions,
      beneficiary: listings.beneficiary,
      withdrawnAt: listings.withdrawnAt,
      createdAt: listings.createdAt,
      domain: impactSubmissions.domain,
      ivValue: impactSubmissions.ivValue,
      methodologyVersion: impactSubmissions.methodologyVersion,
      domainScores: impactSubmissions.domainScores,
      proofLevel: impactSubmissions.proofLevel,
      orgSlug: organizations.slug,
      orgName: organizations.name,
      orgVerified: organizations.verified,
      orgWallet: organizations.walletAddress,
    })
    .from(listings)
    .innerJoin(impactSubmissions, eq(listings.submissionId, impactSubmissions.id))
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .where(and(notHidden(), listingChainScope(opts.chainId)));

  // Grouped by payout wallet, as the creator's own screen counts them.
  const byWallet = new Map<string, { org: { slug: string; name: string; verified: boolean; own: boolean }; impacts: CreatorImpact[] }>();
  for (const r of rows) {
    const w = r.beneficiary.toLowerCase();
    const own = r.orgWallet.toLowerCase() === w;
    const g = byWallet.get(w) ?? { org: { slug: r.orgSlug, name: r.orgName, verified: r.orgVerified, own }, impacts: [] };
    if (own && !g.org.own) g.org = { slug: r.orgSlug, name: r.orgName, verified: r.orgVerified, own };
    g.impacts.push({
      id: r.listingId,
      verifiedAt: r.createdAt,
      impact: {
        methodologyVersion: r.methodologyVersion,
        domain: r.domain,
        ivValue: Number(r.ivValue ?? 0) || 0,
        domainScores: r.domainScores,
        proofLevel: r.proofLevel,
        maxEditions: r.maxEditions,
        withdrawn: r.withdrawnAt != null,
        creatorWallets: [r.beneficiary, r.orgWallet],
      },
      sold: 0,
      buyers: [],
      firstSaleAt: null,
      soldOutAt: null,
    });
    byWallet.set(w, g);
  }

  const out: CreatorBoardRow[] = [];
  for (const [w, g] of byWallet) {
    const level = creatorLevels(g.impacts).find((l) => l.area === area);
    if (!level || level.level === 0) continue;
    out.push({ slug: g.org.slug, name: g.org.name, verifiedOrg: g.org.verified, points: level.points, level, impacts: counts.get(w) ?? 0 });
  }
  return out.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)).slice(0, Math.min(Math.max(1, opts.limit ?? 50), 200));
}

// ---------- Buyers: listed only by their own choice ----------

export interface BuyerBoardRow {
  name: string; // the display name the buyer chose
  key: string; // public profile: /buyer/<key>
  points: number;
  level: AreaLevel;
  trwi: number; // different tRWI held or retired that score in this area
}

/**
 * Buyers of one area, most points first. Only wallets with a row in `buyer_profiles` are read at all: a buyer
 * who has not joined is in no board, whatever they own. A row carries the chosen name and never the wallet.
 */
export async function buyersBoard(db: DB, area: ImpactDomain, opts: { limit?: number; chainId?: number } = {}): Promise<BuyerBoardRow[]> {
  const profiles = await db.select({ wallet: buyerProfiles.wallet, name: buyerProfiles.displayName, key: buyerProfiles.nameKey }).from(buyerProfiles).limit(500);
  const out: BuyerBoardRow[] = [];
  for (const p of profiles) {
    const holdings = (await walletHoldings(db, p.wallet, { chainId: opts.chainId })).filter((h) => !h.ownImpact && !h.withdrawn);
    const points = Math.round(holdings.reduce((n, h) => n + h.points[area], 0) * 1e6) / 1e6;
    if (points <= 0) continue;
    out.push({ name: p.name, key: p.key, points, level: areaLevel(area, points, "buyer"), trwi: holdings.filter((h) => h.points[area] > 0).length });
  }
  return out.sort((a, b) => b.points - a.points || a.key.localeCompare(b.key)).slice(0, Math.min(Math.max(1, opts.limit ?? 50), 200));
}

/** A joined buyer's place on each board where they have points ("3rd in Environment"). */
export async function buyerPlaces(db: DB, key: string, opts: { chainId?: number } = {}): Promise<{ area: ImpactDomain; place: number }[]> {
  const out: { area: ImpactDomain; place: number }[] = [];
  for (const area of IMPACT_AREAS) {
    const i = (await buyersBoard(db, area, { limit: 200, chainId: opts.chainId })).findIndex((r) => r.key === key);
    if (i >= 0) out.push({ area, place: i + 1 });
  }
  return out;
}
