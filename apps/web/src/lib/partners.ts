// Server reads of the public side of partners. Everything here starts from public = true: a partner that is not
// public has no page, no tile, no mark and no filter option.
import { and, eq, inArray } from "drizzle-orm";
import { listings, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";
import type { Network } from "./networks";
import { loadCatalogue, type CatalogueRow } from "./catalogue-load";
import { soldEditions, soldOf } from "./editions-sold";
import { partnerState, type PublicPartner } from "./partner-public";

/** Public partners, in alphabetical order. */
export async function publicPartners(db: DB): Promise<PublicPartner[]> {
  const rows = await db.select().from(partners).where(eq(partners.public, true));
  const out: PublicPartner[] = [];
  for (const r of rows) {
    const state = partnerState(r);
    if (!state || !r.slug) continue;
    out.push({
      id: r.id,
      slug: r.slug,
      name: r.name,
      state,
      kind: r.kind === "verifying" ? "verifying" : "introducing",
      feeBps: r.feeBps,
      description: r.description,
      website: r.website,
      logoPath: r.logoPath,
      checksText: r.checksText,
      intro: r.intro,
      emptyNote: r.emptyNote,
      workNoun: r.workNoun,
      endedAt: r.endedAt,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export interface PartnerImpacts {
  rows: CatalogueRow[]; // listed on this network, newest first
  bought: number | null; // editions; null when the purchase record cannot be read
}

/** Each partner's listed impacts on one network. */
export async function partnerImpacts(db: DB, network: Network, list: PublicPartner[]): Promise<Map<string, PartnerImpacts>> {
  const out = new Map<string, PartnerImpacts>(list.map((p) => [p.id, { rows: [], bought: 0 }]));
  if (list.length === 0) return out;
  const attached = await db
    .select()
    .from(listings)
    .where(and(eq(listings.chainId, network.chain.id), inArray(listings.partnerId, list.map((p) => p.id))));
  if (attached.length === 0) return out;
  const rows = await loadCatalogue(db, network, { ids: attached.map((l) => l.submissionId) });
  const sold = await soldEditions(db, network.chain.id);
  for (const row of rows) {
    const l = attached.find((x) => x.submissionId === row.id);
    const mine = l?.partnerId ? out.get(l.partnerId) : undefined;
    if (!l || !mine) continue;
    mine.rows.push(row);
    const n = soldOf(sold, l);
    mine.bought = n === null || mine.bought === null ? null : mine.bought + n;
  }
  return out;
}
