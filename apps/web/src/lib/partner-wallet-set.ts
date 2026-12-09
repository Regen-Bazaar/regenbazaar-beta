import { and, eq, inArray } from "drizzle-orm";
import { partnerWallets, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";

/** Every wallet the partner has had or is about to have: the creator of an impact may be none of them. */
export async function partnerWalletSet(db: DB, partnerId: string): Promise<Set<string>> {
  const [p] = await db.select({ a: partners.payoutAddress }).from(partners).where(eq(partners.id, partnerId)).limit(1);
  const rows = await db.select({ a: partnerWallets.address, b: partnerWallets.previousAddress }).from(partnerWallets).where(and(eq(partnerWallets.partnerId, partnerId), inArray(partnerWallets.status, ["pending", "confirmed", "applied", "replaced"])));
  return new Set([...(p ? [p.a] : []), ...rows.flatMap((r) => (r.b ? [r.a, r.b] : [r.a]))].map((a) => a.toLowerCase()));
}
