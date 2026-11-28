// Editions already bought, per tRWI, read from our own purchase record (filled from the chain by the record
// job, one to two minutes behind). Nothing here calls the chain.
import { and, eq, sql } from "drizzle-orm";
import { editionEvents } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { tokenGeneration } from "./purchase-record/contracts";

export const soldKey = (generation: number, tokenId: string | number | bigint) => `${generation}:${String(tokenId)}`;

/**
 * Bought editions of every tRWI on one network, keyed by contract generation and token id.
 * Null when the record cannot be read: screens then show no sold count instead of a wrong one.
 */
export async function soldEditions(db: DB, chainId: number): Promise<Map<string, number> | null> {
  const out = new Map<string, number>();
  try {
    const rows = await db
      .select({
        tokenContract: editionEvents.tokenContract,
        tokenId: editionEvents.tokenId,
        sold: sql<string>`sum(${editionEvents.amount})`,
      })
      .from(editionEvents)
      .where(and(eq(editionEvents.chainId, chainId), eq(editionEvents.kind, "bought")))
      .groupBy(editionEvents.tokenContract, editionEvents.tokenId);
    for (const r of rows) {
      const generation = tokenGeneration(chainId, r.tokenContract);
      if (!generation) continue;
      const k = soldKey(generation, String(r.tokenId));
      out.set(k, (out.get(k) ?? 0) + (Number(r.sold) || 0));
    }
  } catch {
    return null;
  }
  return out;
}

/** Bought editions of one listing, never more than it has; null when the record is unavailable. */
export function soldOf(sold: Map<string, number> | null, l: { contractGeneration: number; tokenId: string | number | bigint; maxEditions: number }): number | null {
  if (!sold) return null;
  return Math.min(l.maxEditions, Math.max(0, sold.get(soldKey(l.contractGeneration, l.tokenId)) ?? 0));
}
