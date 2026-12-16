// The catalogue of one network as card rows: read once here, used by the marketplace and by the home page.
// One impact, one network: an impact shows only on the network it is listed on, or (not listed yet) the one it
// was submitted on. Rows without a network belong to the default network.
import { and, desc, eq, inArray } from "drizzle-orm";
import { formatUnits } from "viem";
import { impactSubmissions, listings } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { IMPACT_AREAS, fmtPoints, pointsPerEdition } from "@rb/impact-engine";
import { DEFAULT_NETWORK_KEY, getNetwork, listingPriceUnit, type Network } from "./networks";
import { impactView } from "./impact-view";
import { AREA_CHIP, countryCode, countryName, impactFacts, isArea, proofNumber } from "./impact-facts";
import { sdgNumbers } from "./sdg";
import { coversFor } from "./media";
import { soldEditions, soldOf } from "./editions-sold";
import type { CatItem } from "./catalogue";
import type { ListingCardData } from "../components/ListingCard";
import { notHidden } from "./hidden-impacts";
import { publicPartners } from "./partners";

export type CatalogueRow = CatItem & { card: ListingCardData };

/** `ids` narrows the read to those impacts (a creator's profile). */
export async function loadCatalogue(db: DB, network: Network, opts: { ids?: string[] } = {}): Promise<CatalogueRow[]> {
  if (opts.ids && opts.ids.length === 0) return [];
  const submitted = await db
    .select()
    .from(impactSubmissions)
    .where(and(inArray(impactSubmissions.status, ["verified", "tokenized"]), notHidden(), opts.ids ? inArray(impactSubmissions.id, opts.ids) : undefined))
    .orderBy(desc(impactSubmissions.createdAt))
    .limit(120);

  // Listings of this network: submissionId -> listing. A listed impact is bought on its own page.
  const listingRows = await db
    .select({
      submissionId: listings.submissionId,
      pricePerEdition: listings.pricePerEdition,
      maxEditions: listings.maxEditions,
      contractGeneration: listings.contractGeneration,
      tokenId: listings.tokenId,
      active: listings.active,
      withdrawnAt: listings.withdrawnAt,
      partnerId: listings.partnerId,
    })
    .from(listings)
    .where(eq(listings.chainId, network.chain.id))
    .orderBy(listings.createdAt); // the map keeps the last one: an impact recorded again shows its newest listing
  const listingBySubmission = new Map(listingRows.map((r) => [r.submissionId, r]));
  // Only public partners: any other gives no mark and no filter value.
  const partnerById = new Map((await publicPartners(db)).map((p) => [p.id, { slug: p.slug, name: p.name, logoPath: p.logoPath }]));
  const sold = await soldEditions(db, network.chain.id);
  const covers = await coversFor(db, submitted.map((r) => r.id));

  const listedAnywhere = new Set((await db.select({ submissionId: listings.submissionId }).from(listings)).map((r) => r.submissionId));
  const defaultChainId = getNetwork(DEFAULT_NETWORK_KEY).chain.id;
  return submitted
    .filter((r) => listingBySubmission.has(r.id) || (!listedAnywhere.has(r.id) && (r.chainId ?? defaultChainId) === network.chain.id))
    .map((r) => {
      const l = listingBySubmission.get(r.id);
      const view = impactView(r);
      const unit = l ? listingPriceUnit(network, l.contractGeneration) : null;
      const price = l && unit ? Number(formatUnits(BigInt(l.pricePerEdition), unit.decimals)) : null;
      const bought = l ? soldOf(sold, l) : null;
      const left = l && bought !== null ? l.maxEditions - bought : null;
      const state: ListingCardData["state"] = !l ? "unlisted" : l.withdrawnAt ? "withdrawn" : !l.active ? "paused" : left === 0 ? "soldout" : "sale";
      const sdg = sdgNumbers((r.frameworkTags as { sdg?: unknown } | null)?.sdg);
      const partner = (l?.partnerId && partnerById.get(l.partnerId)) || null;
      return {
        id: r.id,
        title: r.title,
        area: isArea(r.domain) ? r.domain : null,
        country: countryCode(r.context),
        sdg,
        proof: proofNumber(view.proofLevel),
        iv: view.iv,
        v02: view.version === "v0.2",
        created: r.createdAt.getTime(),
        price,
        left,
        buyable: state === "sale",
        partner: partner?.slug ?? null,
        card: {
          partner,
          id: r.id,
          cover: covers.get(r.id) ?? null,
          title: r.title,
          domain: r.domain,
          sdg,
          place: countryName(r.context),
          iv: view.iv,
          v02: view.version === "v0.2",
          facts: impactFacts(r.ivResult),
          gives: l && state === "sale" ? givesLine(r, l.maxEditions) : null,
          proof: proofNumber(view.proofLevel),
          price: price !== null && unit ? { amount: price.toLocaleString("en-US", { maximumFractionDigits: 4 }), symbol: unit.symbol } : null,
          state,
        },
      };
    });
}

/** "+0.24 Environment": points one edition gives in the impact's strongest area (areas are never added). */
function givesLine(r: typeof impactSubmissions.$inferSelect, maxEditions: number): string | null {
  const p = pointsPerEdition({ methodologyVersion: r.methodologyVersion, domain: r.domain, ivValue: Number(r.ivValue ?? 0) || 0, domainScores: r.domainScores, proofLevel: r.proofLevel, maxEditions, withdrawn: false, creatorWallets: [] });
  const best = IMPACT_AREAS.filter((a) => p[a] > 0).sort((a, b) => p[b] - p[a])[0];
  return best ? `+${fmtPoints(p[best])} ${AREA_CHIP[best]}` : null;
}
