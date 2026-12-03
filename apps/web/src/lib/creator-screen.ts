// "My impacts" for a creator: every impact paid to one wallet, its status track, sales and what the creator
// needs to know. Server only; the caller has already proven the wallet (creator sign-in).
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { actionLog, editionEvents, impactSubmissions, listings, organizations, partners, verifications, withdrawalRequests } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { formatUnits } from "viem";
import { saleSplitBps } from "./partner-share";
import { tokenGeneration, recordedCurrency } from "./purchase-record/contracts";
import { networkByChainId } from "./networks";
import { sdgNumbers } from "./sdg";
import { editionLimit, limitFactsFor, type LimitState } from "./edition-limit";

export type TrackStep = "sent" | "checked" | "verified" | "sale" | "soldout";
export type TrackMark = "done" | "now" | "warn" | "bad" | "todo";

export interface CreatorImpactRow {
  submissionId: string;
  title: string;
  domain: string | null;
  sdgs: number[];
  context: unknown;
  status: string;
  createdAt: Date;
  track: Record<TrackStep, TrackMark>;
  /** What the creator should know now, newest first: a validator's question, a refusal, a review request. */
  notice: { kind: "asked" | "rejected" | "review"; date: Date; text: string | null } | null;
  /** Rejected, not listed and scored by the current method: "Edit and send again" is offered. */
  canResubmit: boolean;
  listing: null | {
    id: string;
    chainId: number;
    network: string | null;
    maxEditions: number;
    sold: number;
    buyers: number;
    active: boolean;
    pausedByCreator: boolean;
    withdrawn: boolean;
    withdrawnAt: Date | null;
    withdrawnReason: string | null;
    underReview: boolean;
    firstSaleAt: Date | null;
    paid: { amount: string; symbol: string }[]; // the creator's share of what buyers paid, per coin
    limit: LimitState | null;
    canStop: boolean;
    canResume: boolean;
  };
}

const lower = (s: string) => s.toLowerCase();

/** Impacts whose payout wallet (listing) or submitting organisation wallet (not listed yet) is `wallet`. */
export async function creatorImpacts(db: DB, wallet: string): Promise<CreatorImpactRow[]> {
  const w = lower(wallet);
  const subs = await db
    .select({ s: impactSubmissions, orgWallet: organizations.walletAddress })
    .from(impactSubmissions)
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .leftJoin(listings, eq(listings.submissionId, impactSubmissions.id))
    .where(or(sql`lower(${listings.beneficiary}) = ${w}`, and(sql`${listings.id} is null`, sql`lower(${organizations.walletAddress}) = ${w}`)))
    .orderBy(desc(impactSubmissions.createdAt));
  const ids = [...new Set(subs.map((r) => r.s.id))];
  if (!ids.length) return [];
  const ls = await db.select().from(listings).where(inArray(listings.submissionId, ids));
  const mine = ls.filter((l) => lower(l.beneficiary) === w);
  const decisions = await db.select().from(verifications).where(inArray(verifications.submissionId, ids)).orderBy(desc(verifications.createdAt));
  // When each impact was last sent again: a request for proof answered that way is no longer open.
  const resent = await db
    .select({ id: actionLog.objectId, at: actionLog.createdAt })
    .from(actionLog)
    .where(and(eq(actionLog.action, "resubmit"), inArray(actionLog.objectId, ids)))
    .orderBy(desc(actionLog.createdAt));
  const requests = mine.length ? await db.select().from(withdrawalRequests).where(inArray(withdrawalRequests.listingId, mine.map((l) => l.id))).orderBy(desc(withdrawalRequests.createdAt)) : [];
  const partnerRows = await db.select().from(partners);
  const sales = mine.length
    ? await db
        .select({ chainId: editionEvents.chainId, tokenContract: editionEvents.tokenContract, tokenId: editionEvents.tokenId, wallet: editionEvents.wallet, amount: editionEvents.amount, currency: editionEvents.currency, totalPaid: editionEvents.totalPaid, time: editionEvents.blockTime })
        .from(editionEvents)
        .where(and(eq(editionEvents.kind, "bought"), or(...mine.map((l) => and(eq(editionEvents.chainId, l.chainId), eq(editionEvents.tokenId, String(l.tokenId)))))))
        .orderBy(editionEvents.blockNumber, editionEvents.logIndex)
    : [];

  const out: CreatorImpactRow[] = [];
  const seen = new Set<string>();
  for (const { s, orgWallet } of subs) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const l = mine.find((x) => x.submissionId === s.id) ?? null;
    if (!l && ls.some((x) => x.submissionId === s.id)) continue; // listed with another payout wallet
    if (!l && lower(orgWallet) !== w) continue;
    const last = decisions.find((d) => d.submissionId === s.id) ?? null;
    const open = l ? requests.find((r) => r.listingId === l.id && (r.status === "open" || r.status === "approving")) : undefined;
    let listing: CreatorImpactRow["listing"] = null;
    let sold = 0;
    if (l) {
      const own = [lower(l.beneficiary), lower(orgWallet)];
      const ev = sales.filter((e) => e.chainId === l.chainId && String(e.tokenId) === String(l.tokenId) && tokenGeneration(e.chainId, e.tokenContract) === l.contractGeneration);
      sold = ev.reduce((n, e) => n + Number(e.amount), 0);
      const partner = l.partnerId ? partnerRows.find((p) => p.id === l.partnerId) : null;
      const bps = saleSplitBps(partner?.feeBps ?? 0).creator;
      const byCoin = new Map<string, bigint>();
      for (const e of ev) if (e.currency && e.totalPaid != null) byCoin.set(lower(e.currency), (byCoin.get(lower(e.currency)) ?? 0n) + BigInt(String(e.totalPaid)));
      const paid = [...byCoin].map(([cur, total]) => {
        const coin = recordedCurrency(l.chainId, cur);
        const share = (total * BigInt(bps)) / 10_000n;
        return { amount: coin ? Number(formatUnits(share, coin.decimals)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : share.toString(), symbol: coin?.symbol ?? "units" };
      });
      const withdrawn = l.withdrawnAt != null;
      const paused = !l.active && !withdrawn;
      const pausedByCreator = paused && l.pausedByCreatorAt != null;
      listing = {
        id: l.id,
        chainId: l.chainId,
        network: networkByChainId(l.chainId)?.chain.name ?? null,
        maxEditions: l.maxEditions,
        sold,
        buyers: new Set(ev.map((e) => e.wallet && lower(e.wallet)).filter((x): x is string => !!x && !own.includes(x))).size,
        active: l.active,
        pausedByCreator,
        withdrawn,
        withdrawnAt: l.withdrawnAt,
        withdrawnReason: l.withdrawnReason,
        underReview: !!open,
        firstSaleAt: ev[0]?.time ?? null,
        paid,
        // The edition limit is a revision 4 rule; no network runs revision 4 today.
        limit: l.contractGeneration === 4 ? editionLimit(await limitFactsFor(db, l.id, new Date())) : null,
        canStop: l.active && !withdrawn && sold < l.maxEditions,
        canResume: pausedByCreator && !open,
      };
    }
    const rejected = s.status === "rejected";
    const answeredAt = resent.find((r) => r.id === s.id)?.at ?? null;
    const asked = !rejected && last?.decision === "request_info" && !["verified", "tokenized"].includes(s.status) && !(answeredAt && answeredAt >= last.createdAt);
    const verified = ["verified", "tokenized"].includes(s.status);
    const soldOut = !!listing && listing.sold >= listing.maxEditions;
    const track: Record<TrackStep, TrackMark> = {
      sent: s.status === "draft" || s.status === "scored" ? "todo" : "done",
      checked: rejected ? "bad" : asked ? "warn" : verified ? "done" : s.status === "pending_verification" ? "now" : "todo",
      verified: verified ? "done" : "todo",
      sale: soldOut ? "done" : listing && !listing.withdrawn ? "now" : "todo",
      soldout: soldOut ? "done" : "todo",
    };
    const notice: CreatorImpactRow["notice"] = open
      ? { kind: "review", date: open.createdAt, text: open.reason }
      : rejected && last
        ? { kind: "rejected", date: last.createdAt, text: last.note }
        : asked && last
          ? { kind: "asked", date: last.createdAt, text: last.note }
          : null;
    out.push({ submissionId: s.id, title: s.title, domain: s.domain, sdgs: sdgNumbers((s.frameworkTags as { sdg?: unknown } | null)?.sdg), context: { periodStart: (s.context as { periodStart?: unknown } | null)?.periodStart ?? null, periodEnd: (s.context as { periodEnd?: unknown } | null)?.periodEnd ?? null }, status: s.status, createdAt: s.createdAt, track, notice, canResubmit: (rejected || (asked && s.status === "pending_verification")) && !listing && s.methodologyVersion === "v0.2", listing });
  }
  return out;
}
