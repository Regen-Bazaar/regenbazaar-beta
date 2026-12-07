// What the public sees of a partner. Pure: shared by server pages and client filters.

export type PartnerState = "active" | "closed" | "suspended" | "ended";

export interface PublicPartner {
  id: string;
  slug: string;
  name: string;
  state: PartnerState;
  kind: "verifying" | "introducing";
  feeBps: number;
  description: string | null;
  website: string | null;
  logoPath: string | null;
  checksText: string | null;
  intro: string | null;
  emptyNote: string | null;
  workNoun: string | null;
  endedAt: Date | null;
}

/** Until the join flow exists, "Become a partner" opens the community chat. */
export const PARTNER_CONTACT = "https://t.me/regen_bazaar";

/** The standard share, drawn where no single partner is meant. */
export const STANDARD_PARTNER_BPS = 250;

/** A switched-off partner row sells nothing, whatever its status says. Null: not a public state. */
export function partnerState(row: { active: boolean; status: string }): PartnerState | null {
  if (!["active", "closed", "suspended", "ended"].includes(row.status)) return null;
  return row.active ? (row.status as PartnerState) : "suspended";
}

/** Partners that are shown in lists: public ones that are still partners and whose sales are not stopped. */
export const listedPartners = (all: PublicPartner[]) => all.filter((p) => p.state === "active" || p.state === "closed");

/** What a card and a filter need to know about a partner. */
export type PartnerTag = Pick<PublicPartner, "slug" | "name" | "logoPath">;

/** The "From partners" block: listed partners with something on sale here, each with those impacts. Empty = no block. */
export function shelfPartners<R extends { partner: string | null; buyable: boolean }>(partners: PublicPartner[], rows: R[]) {
  return listedPartners(partners)
    .map((partner) => ({ partner, onSale: rows.filter((r) => r.buyable && r.partner === partner.slug) }))
    .filter((x) => x.onSale.length > 0);
}

export const impactsOnSale = (n: number) => `${n} ${n === 1 ? "impact" : "impacts"} on sale`;
