// Everything the impact page and the three pages behind its links read about one impact. Server only.
import { cache } from "react";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { editionEvents, externalCleanups, impactSubmissions, listings, organizations, partners, verifications, withdrawalRequests } from "@rb/db/schema";
import { getDb } from "./db";
import { currentNetwork } from "./network-server";
import { networkByChainId } from "./networks";
import { tokenGeneration } from "./purchase-record/contracts";
import { verifiedImpactCount } from "./purchase-record/progress";
import { isUuid } from "./uuid";
import { publicPartners } from "./partners";
import { CLEANUP_SOURCES } from "./decleanup/sources";
import type { DeCleanupCleanup } from "./decleanup/read";

export const PUBLIC_STATUSES = ["verified", "tokenized"];

export interface TokenCounts {
  bought: number;
  retired: number;
  firstBoughtAt: Date | null;
}

/** Bought and retired editions of one tRWI from our purchase record; null when the record cannot be read. */
async function tokenCounts(chainId: number, generation: number, tokenId: string, maxEditions: number): Promise<TokenCounts | null> {
  try {
    const db = await getDb();
    const rows = await db
      .select({
        tokenContract: editionEvents.tokenContract,
        kind: editionEvents.kind,
        n: sql<string>`sum(${editionEvents.amount})`,
        first: sql<string | null>`min(${editionEvents.blockTime})`,
      })
      .from(editionEvents)
      .where(and(eq(editionEvents.chainId, chainId), eq(editionEvents.tokenId, tokenId), inArray(editionEvents.kind, ["bought", "retired"])))
      .groupBy(editionEvents.tokenContract, editionEvents.kind);
    const out: TokenCounts = { bought: 0, retired: 0, firstBoughtAt: null };
    for (const r of rows) {
      if (tokenGeneration(chainId, r.tokenContract) !== generation) continue;
      if (r.kind === "bought") {
        out.bought += Number(r.n) || 0;
        const t = r.first ? new Date(r.first) : null;
        if (t && !Number.isNaN(t.getTime()) && (!out.firstBoughtAt || t < out.firstBoughtAt)) out.firstBoughtAt = t;
      } else out.retired += Number(r.n) || 0;
    }
    out.bought = Math.min(maxEditions, out.bought);
    return out;
  } catch {
    return null;
  }
}

/** Link to the DeCleanup record registered with this impact, as it was read at approval. */
async function cleanupRecord(impactId: string): Promise<{ href: string; explorer: string } | null> {
  const db = await getDb();
  const [row] = await db
    .select({ source: externalCleanups.source, snapshot: externalCleanups.snapshot })
    .from(externalCleanups)
    .where(and(eq(externalCleanups.impactId, impactId), inArray(externalCleanups.state, ["reserved", "listed", "sold"])))
    .limit(1);
  const source = row && Object.values(CLEANUP_SOURCES).find((s) => s.key === row.source);
  const tx = (row?.snapshot as DeCleanupCleanup | undefined)?.approvalTx;
  if (!source || !tx || !/^0x[0-9a-fA-F]{64}$/.test(tx)) return null;
  return { href: `${source.explorer}/tx/${tx}`, explorer: source.explorer.includes("celoscan") ? "Celoscan" : "Basescan" };
}

/** Null when there is no such impact. Cached for the length of one request. */
export const loadImpact = cache(async (id: string) => {
  if (!isUuid(id)) return null;
  const NETWORK = await currentNetwork();
  const db = await getDb();
  const [row] = await db
    .select({ s: impactSubmissions, orgId: organizations.id, orgName: organizations.name, orgSlug: organizations.slug, orgWallet: organizations.walletAddress })
    .from(impactSubmissions)
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .where(eq(impactSubmissions.id, id))
    .limit(1);
  if (!row) return null;
  const s = row.s;

  const [lastReview] = await db.select().from(verifications).where(eq(verifications.submissionId, id)).orderBy(desc(verifications.createdAt)).limit(1);
  const [listing] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.submissionId, id), eq(listings.chainId, NETWORK.chain.id)))
    .orderBy(desc(listings.createdAt)) // a generation 5 impact recorded again has an older, withdrawn listing: the newest shows
    .limit(1);
  const [partner] = listing?.partnerId
    ? await db.select({ name: partners.name, feeBps: partners.feeBps }).from(partners).where(eq(partners.id, listing.partnerId)).limit(1)
    : [];
  // The "Came through" block is for public partners only.
  const came = listing?.partnerId ? ((await publicPartners(db)).find((p) => p.id === listing.partnerId) ?? null) : null;
  const sourceRecord = came?.slug === "decleanup" ? await cleanupRecord(id) : null;
  // One impact, one network: if it is listed elsewhere, point there.
  const [elsewhere] = listing ? [] : await db.select({ chainId: listings.chainId }).from(listings).where(eq(listings.submissionId, id)).limit(1);
  const otherNet = elsewhere ? networkByChainId(elsewhere.chainId) : undefined;

  const counts = listing ? await tokenCounts(listing.chainId, listing.contractGeneration, String(listing.tokenId), listing.maxEditions) : null;
  const [dispute] = listing
    ? await db
        .select({ id: withdrawalRequests.id })
        .from(withdrawalRequests)
        .where(and(eq(withdrawalRequests.listingId, listing.id), eq(withdrawalRequests.status, "open")))
        .limit(1)
    : [];
  // The same count as the ranks board and the creator profile: verified, listed, not withdrawn, on the network the impact is listed on (this one when it is not listed).
  const creatorVerified = await verifiedImpactCount(db, row.orgWallet, elsewhere?.chainId ?? NETWORK.chain.id);

  return {
    NETWORK,
    s,
    isPublic: PUBLIC_STATUSES.includes(s.status),
    org: { id: row.orgId, name: row.orgName, slug: row.orgSlug, verifiedImpacts: creatorVerified },
    lastReview: lastReview ?? null,
    listing: listing ?? null,
    partner: partner ?? null,
    came,
    sourceRecord,
    otherNet: otherNet ?? null,
    counts,
    underReview: !!dispute,
  };
});

export type LoadedImpact = NonNullable<Awaited<ReturnType<typeof loadImpact>>>;

/** A short name for back links: the part of the title after the last comma, when it is short enough. */
export function shortTitle(title: string): string {
  const clean = title.replace(/\s*\((test data|rehearsal)[^)]*\)\s*$/i, "").trim();
  const tail = clean.split(",").pop()?.trim() ?? "";
  if (clean.includes(",") && tail.length >= 4 && tail.length <= 28) return tail;
  return clean.length > 28 ? `${clean.slice(0, 27).trimEnd()}…` : clean;
}
