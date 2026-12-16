// Server read of the impacts each partner has listed on one network.
import { and, desc, eq, inArray } from "drizzle-orm";
import { listings } from "@rb/db/schema";
import type { DB } from "@rb/db";
import type { Network } from "./networks";
import { loadCatalogue, type CatalogueRow } from "./catalogue-load";
import { soldEditions, soldOf } from "./editions-sold";
import type { PublicPartner } from "./partner-public";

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
    .where(and(eq(listings.chainId, network.chain.id), inArray(listings.partnerId, list.map((p) => p.id))))
    .orderBy(desc(listings.createdAt));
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
