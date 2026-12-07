// Catalogue rules: what the filters keep and how the list is ordered. Pure, shared by the server page and the
// phone sheets (which count the result before the visitor applies a filter).
//
// The sort rule (owner, 28.11.2026): a list that mixes areas is ordered only by things that mean the same in
// every area: date, price, editions left, proof level. Impact Value orders a list only inside one area, and
// "Impact Value per dollar" does not exist: it would put weaker proof first.

export interface CatItem {
  id: string;
  title: string;
  area: string | null;
  country: string | null; // ISO code
  sdg: number[];
  proof: number; // 1..4, 0 = scored before proof levels
  iv: number;
  v02: boolean; // Impact Value of the current methodology (the older one is on another scale)
  created: number; // ms
  price: number | null; // one edition, in the network's sale currency; null = not on sale here
  left: number | null; // editions left; null = not on sale here
  buyable: boolean;
  partner: string | null; // slug of the public partner it came through; never changes the order of a list
}

export interface CatFilter {
  area?: string;
  proof?: number; // at least
  country?: string;
  sdg?: number;
  partner?: string; // a partner's slug, or "any"
  q?: string;
  all?: boolean; // sold out and not on sale too
}

export const SORTS = [
  { key: "new", label: "Newest first", short: "Newest", icon: "calendar" },
  { key: "price", label: "Price, low to high", short: "Price", icon: "wallet", hint: "for one edition" },
  { key: "left", label: "Editions left, fewest first", short: "Editions left", icon: "grid" },
  { key: "proof", label: "Proof level, highest first", short: "Proof level", icon: "shield" },
  { key: "iv", label: "Impact Value, highest first", short: "Impact Value", icon: "seal" },
] as const;

export type SortKey = (typeof SORTS)[number]["key"];

/** Impact Value orders the list only when one area is chosen; anything unknown falls back to newest. */
export function effectiveSort(sort: string | undefined, area: string | undefined): SortKey {
  const known = SORTS.find((s) => s.key === sort)?.key ?? "new";
  return known === "iv" && !area ? "new" : known;
}

export function filterItems<T extends CatItem>(items: T[], f: CatFilter): T[] {
  const q = (f.q ?? "").toLowerCase().trim();
  return items.filter((r) => {
    if (f.area && r.area !== f.area) return false;
    if (f.proof && r.proof < f.proof) return false;
    if (f.country && r.country !== f.country) return false;
    if (f.sdg && !r.sdg.includes(f.sdg)) return false;
    if (f.partner && (f.partner === "any" ? !r.partner : r.partner !== f.partner)) return false;
    if (q && !r.title.toLowerCase().includes(q)) return false;
    if (!f.all && !r.buyable) return false;
    return true;
  });
}

const newest = (a: CatItem, b: CatItem) => b.created - a.created;
// Rows without the value go last, in date order.
const withLast = (v: (r: CatItem) => number | null, dir: 1 | -1) => (a: CatItem, b: CatItem) => {
  const x = v(a);
  const y = v(b);
  if (x === null || y === null) return x === null ? (y === null ? newest(a, b) : 1) : -1;
  return x === y ? newest(a, b) : (x - y) * dir;
};

export function sortItems<T extends CatItem>(items: T[], sort: SortKey): T[] {
  const out = [...items];
  if (sort === "price") out.sort(withLast((r) => r.price, 1));
  else if (sort === "left") out.sort(withLast((r) => (r.buyable ? r.left : null), 1));
  else if (sort === "proof") out.sort((a, b) => b.proof - a.proof || newest(a, b));
  // Inside one area; impacts scored with the older methodology are on another scale and follow the current ones.
  else if (sort === "iv") out.sort((a, b) => Number(b.v02) - Number(a.v02) || b.iv - a.iv || newest(a, b));
  else out.sort(newest);
  return out;
}

/** Query string of the marketplace for a set of choices; empty values are left out. */
export function catalogueHref(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "" || v === false) continue;
    qs.set(k, v === true ? "1" : String(v));
  }
  const s = qs.toString();
  return s ? `/marketplace?${s}` : "/marketplace";
}
