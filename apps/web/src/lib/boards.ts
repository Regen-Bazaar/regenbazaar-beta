// Boards per impact area (gamification 2.5). There is no overall board: areas are never added together.
// Creators are public. Nothing here returns a wallet address: a board row carries a name and a profile link.
import { eq } from "drizzle-orm";
import { impactSubmissions, listings, organizations } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { creatorLevels, type AreaLevel, type CreatorImpact, type ImpactDomain } from "@rb/impact-engine";

export interface CreatorBoardRow {
  slug: string; // public profile: /creator/<slug>
  name: string;
  verifiedOrg: boolean;
  points: number;
  level: AreaLevel;
  impacts: number; // verified, listed, not withdrawn impacts that score in this area
}

/** Creators of one area, most points first. A creator is the organisation behind a payout wallet. */
export async function creatorsBoard(db: DB, area: ImpactDomain, opts: { limit?: number } = {}): Promise<CreatorBoardRow[]> {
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
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id));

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
  for (const g of byWallet.values()) {
    const level = creatorLevels(g.impacts).find((l) => l.area === area);
    if (!level || level.level === 0) continue;
    const impacts = g.impacts.filter((i) => !i.impact.withdrawn && creatorLevels([i]).some((l) => l.area === area && l.level > 0)).length;
    out.push({ slug: g.org.slug, name: g.org.name, verifiedOrg: g.org.verified, points: level.points, level, impacts });
  }
  return out.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)).slice(0, Math.min(Math.max(1, opts.limit ?? 50), 200));
}
