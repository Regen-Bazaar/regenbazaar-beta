// Server reads of the public side of partners. Everything here starts from public = true: a partner that is not
// public has no page, no tile, no mark and no filter option.
import { eq } from "drizzle-orm";
import { partners } from "@rb/db/schema";
import type { DB } from "@rb/db";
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
