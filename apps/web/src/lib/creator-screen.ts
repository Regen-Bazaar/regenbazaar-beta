// "My impacts" for a creator: every impact paid to one wallet, its status track, sales and what the creator
// needs to know. Server only; the caller has already proven the wallet (creator sign-in).
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { actionLog, impactSubmissions, listings, organizations, partners, verifications, withdrawalRequests } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { boughtEvents, salesOfListing } from "./listing-sales";
import { networkByChainId } from "./networks";
import { sdgNumbers } from "./sdg";
import { editionLimit, limitFactsFor, type LimitState } from "./edition-limit";
import { answersFor } from "./partner-claim";
import { partnerLine, type PartnerLine } from "./creator-partner-line";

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
  partner: PartnerLine | null; // the partner the creator named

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
  const ls = await db.select().from(listings).where(inArray(listings.submissionId, ids)).orderBy(desc(listings.createdAt)); // newest first: an impact recorded again keeps its older listing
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
  const events = await boughtEvents(db, mine);
  const answers = await answersFor(db, subs.map((r) => r.s));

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
      const partner = l.partnerId ? partnerRows.find((p) => p.id === l.partnerId) : null;
      const sales = salesOfListing(l, events, partner?.feeBps ?? 0, [l.beneficiary, orgWallet]);
      sold = sales.sold;
      const withdrawn = l.withdrawnAt != null;
      const paused = !l.active && !withdrawn;
      const pausedByCreator = paused && l.pausedByCreatorAt != null;
      listing = {
        id: l.id,
        chainId: l.chainId,
        network: networkByChainId(l.chainId)?.chain.name ?? null,
        maxEditions: l.maxEditions,
        sold,
        buyers: sales.buyers,
        active: l.active,
        pausedByCreator,
        withdrawn,
        withdrawnAt: l.withdrawnAt,
        withdrawnReason: l.withdrawnReason,
        underReview: !!open,
        firstSaleAt: sales.firstSaleAt,
        paid: sales.paid,
        // The edition limit is a revision 4 rule; no network runs revision 4 today.
        limit: l.contractGeneration >= 4 ? editionLimit(await limitFactsFor(db, l.id, new Date())) : null,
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
    const claimed = s.claimedPartnerId ? partnerRows.find((p) => p.id === s.claimedPartnerId) : undefined;
    const answer = answers.get(s.id);
    const partnerSays = claimed
      ? partnerLine({ partner: claimed, listed: l ? { withPartner: l.partnerId === claimed.id } : null, rejected, answer: answer ? { answer: answer.answer, at: answer.createdAt, reason: answer.reason } : null })
      : null;
    out.push({ partner: partnerSays, submissionId: s.id, title: s.title, domain: s.domain, sdgs: sdgNumbers((s.frameworkTags as { sdg?: unknown } | null)?.sdg), context: { periodStart: (s.context as { periodStart?: unknown } | null)?.periodStart ?? null, periodEnd: (s.context as { periodEnd?: unknown } | null)?.periodEnd ?? null }, status: s.status, createdAt: s.createdAt, track, notice, canResubmit: (rejected || (asked && s.status === "pending_verification")) && !listing && s.methodologyVersion === "v0.2", listing });
  }
  return out;
}
