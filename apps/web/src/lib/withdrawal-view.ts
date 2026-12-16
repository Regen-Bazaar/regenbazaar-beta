// What the validator cabinet shows about withdrawing one listed impact: the listing, what was sold and the request
// that is open on it, if any. Server only; the caller has already checked the validator session.
import { and, desc, eq, inArray } from "drizzle-orm";
import { impactSubmissions, listings, organizations, partners, users, withdrawalRequests } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { boughtEvents, salesOfListing } from "./listing-sales";
import { networkByChainId, type Network } from "./networks";
import { sdgNumbers } from "./sdg";
import { canWithdraw } from "./withdrawals";

export interface WithdrawListing {
  listingId: string;
  submissionId: string;
  title: string;
  domain: string | null;
  sdgs: number[];
  tokenId: string;
  network: string | null;
  listedAt: string;
  maxEditions: number;
  sold: number;
  buyers: number;
  paid: { amount: string; symbol: string }[];
  /** The contracts on this network have a withdrawn mark. */
  supported: boolean;
  onSale: boolean;
  pausedByRequestAt: string | null;
  pausedByCreator: boolean;
  withdrawnAt: string | null;
  withdrawnReason: string | null;
}

export interface OpenRequest {
  id: string;
  status: "open" | "approving";
  reason: string;
  askedBy: string;
  /** Lower case; null for the shared access code. The screens use it to hide the decision from whoever asked. */
  askedWallet: string | null;
  askedAt: string;
}

export interface WithdrawView {
  listing: WithdrawListing;
  request: OpenRequest | null;
}

type Resolve = (chainId: number) => Network | undefined;

const OPEN = ["open", "approving"] as const;
const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

async function views(db: DB, ls: (typeof listings.$inferSelect)[], resolve: Resolve): Promise<WithdrawView[]> {
  if (!ls.length) return [];
  const subs = await db
    .select({ id: impactSubmissions.id, title: impactSubmissions.title, domain: impactSubmissions.domain, tags: impactSubmissions.frameworkTags, orgWallet: organizations.walletAddress })
    .from(impactSubmissions)
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .where(inArray(impactSubmissions.id, ls.map((l) => l.submissionId)));
  const requests = await db
    .select({ r: withdrawalRequests, name: users.displayName })
    .from(withdrawalRequests)
    .leftJoin(users, eq(withdrawalRequests.requestedBy, users.id))
    .where(and(inArray(withdrawalRequests.listingId, ls.map((l) => l.id)), inArray(withdrawalRequests.status, [...OPEN])))
    .orderBy(desc(withdrawalRequests.createdAt));
  const partnerRows = await db.select({ id: partners.id, feeBps: partners.feeBps }).from(partners);
  const events = await boughtEvents(db, ls);
  return ls.flatMap((l) => {
    const s = subs.find((x) => x.id === l.submissionId);
    if (!s) return [];
    const sales = salesOfListing(l, events, partnerRows.find((p) => p.id === l.partnerId)?.feeBps ?? 0, [l.beneficiary, s.orgWallet]);
    const open = requests.find((x) => x.r.listingId === l.id);
    return [
      {
        listing: {
          listingId: l.id,
          submissionId: l.submissionId,
          title: s.title,
          domain: s.domain,
          sdgs: sdgNumbers((s.tags as { sdg?: string[] } | null)?.sdg),
          tokenId: String(l.tokenId),
          network: resolve(l.chainId)?.chain.name ?? null,
          listedAt: l.createdAt.toISOString(),
          maxEditions: l.maxEditions,
          sold: sales.sold,
          buyers: sales.buyers,
          paid: sales.paid,
          supported: canWithdraw(l, resolve),
          onSale: l.active && !l.withdrawnAt,
          pausedByRequestAt: l.pausedByRequestAt?.toISOString() ?? null,
          pausedByCreator: l.pausedByCreatorAt != null,
          withdrawnAt: l.withdrawnAt?.toISOString() ?? null,
          withdrawnReason: l.withdrawnReason,
        },
        request: open
          ? {
              id: open.r.id,
              status: open.r.status as OpenRequest["status"],
              reason: open.r.reason,
              askedBy: open.name ?? (open.r.requestedWallet ? short(open.r.requestedWallet) : "shared access code"),
              askedWallet: open.r.requestedWallet?.toLowerCase() ?? null,
              askedAt: open.r.createdAt.toISOString(),
            }
          : null,
      },
    ];
  });
}

/** The listing of one impact (the one under a request, if there are several), or null when it is not listed. */
export async function withdrawViewOf(db: DB, submissionId: string, resolve: Resolve = networkByChainId): Promise<WithdrawView | null> {
  const all = await views(db, await db.select().from(listings).where(eq(listings.submissionId, submissionId)).orderBy(desc(listings.createdAt)), resolve);
  return all.find((v) => v.request) ?? all[0] ?? null;
}

/** Every impact with a request an admin still has to decide, oldest first. */
export async function openWithdrawViews(db: DB, resolve: Resolve = networkByChainId): Promise<WithdrawView[]> {
  const open = await db.select({ id: withdrawalRequests.listingId }).from(withdrawalRequests).where(inArray(withdrawalRequests.status, [...OPEN]));
  if (!open.length) return [];
  const ls = await db.select().from(listings).where(inArray(listings.id, open.map((r) => r.id)));
  return (await views(db, ls, resolve)).sort((a, b) => a.request!.askedAt.localeCompare(b.request!.askedAt));
}
