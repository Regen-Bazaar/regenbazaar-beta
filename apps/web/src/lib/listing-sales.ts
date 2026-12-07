// What one listing has sold, from the purchase record: editions, buyers and the creator's share per coin.
// Used by the creator's own screen and by the validator's withdrawal screens.
import { and, eq, or } from "drizzle-orm";
import { editionEvents } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { formatUnits } from "viem";
import { saleSplitBps } from "./partner-share";
import { tokenGeneration, recordedCurrency } from "./purchase-record/contracts";

const lower = (s: string) => s.toLowerCase();

type Listed = { chainId: number; tokenId: string | number | bigint; contractGeneration: number };

/** Purchases of these listings' tokens, oldest first. */
export async function boughtEvents(db: DB, listed: Listed[]) {
  if (!listed.length) return [];
  return db
    .select({ chainId: editionEvents.chainId, tokenContract: editionEvents.tokenContract, tokenId: editionEvents.tokenId, wallet: editionEvents.wallet, amount: editionEvents.amount, currency: editionEvents.currency, totalPaid: editionEvents.totalPaid, time: editionEvents.blockTime })
    .from(editionEvents)
    .where(and(eq(editionEvents.kind, "bought"), or(...listed.map((l) => and(eq(editionEvents.chainId, l.chainId), eq(editionEvents.tokenId, String(l.tokenId)))))))
    .orderBy(editionEvents.blockNumber, editionEvents.logIndex);
}

/** `own` are the creator's wallets: their purchases are editions sold, but they are not counted as buyers. */
export function salesOfListing(l: Listed, events: Awaited<ReturnType<typeof boughtEvents>>, partnerFeeBps: number, own: string[]) {
  const ev = events.filter((e) => e.chainId === l.chainId && String(e.tokenId) === String(l.tokenId) && tokenGeneration(e.chainId, e.tokenContract) === l.contractGeneration);
  const mine = own.map(lower);
  const bps = saleSplitBps(partnerFeeBps).creator;
  const byCoin = new Map<string, bigint>();
  for (const e of ev) if (e.currency && e.totalPaid != null) byCoin.set(lower(e.currency), (byCoin.get(lower(e.currency)) ?? 0n) + BigInt(String(e.totalPaid)));
  return {
    sold: ev.reduce((n, e) => n + Number(e.amount), 0),
    buyers: new Set(ev.map((e) => e.wallet && lower(e.wallet)).filter((x): x is string => !!x && !mine.includes(x))).size,
    firstSaleAt: ev[0]?.time ?? null,
    paid: [...byCoin].map(([cur, total]) => {
      const coin = recordedCurrency(l.chainId, cur);
      const share = (total * BigInt(bps)) / 10_000n;
      return { amount: coin ? Number(formatUnits(share, coin.decimals)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : share.toString(), symbol: coin?.symbol ?? "units" };
    }),
  };
}
