import { NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { impactSubmissions, listings } from "@rb/db/schema";
import { getDb } from "../../../lib/db";
import { clientIp, rateLimit } from "../../../lib/rate-limit";
import { buyerProgress } from "../../../lib/purchase-record/progress";
import { sdgNumbers } from "../../../lib/sdg";
import { scopeChainId } from "../../../lib/network-scope";
import { currentNetwork } from "../../../lib/network-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/my-impact?wallet=0x… — levels, badges, streak, units and collection of the connected wallet, on every
// network. Everything here is public on the chain already; purchase prices and the history list are not in it.
export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) return NextResponse.json({ error: "not a wallet address" }, { status: 400 });
  if (!rateLimit(`my-impact:${clientIp(req)}`, 60, 60_000)) return NextResponse.json({ error: "too many requests, try again in a minute" }, { status: 429 });
  const db = await getDb();
  const p = await buyerProgress(db, wallet, new Date(), { chainId: scopeChainId(await currentNetwork()) });
  const ids = [...new Set(p.holdings.map((h) => h.submissionId).filter((x): x is string => !!x))];
  const subs = ids.length
    ? await db.select({ id: impactSubmissions.id, tags: impactSubmissions.frameworkTags }).from(impactSubmissions).where(inArray(impactSubmissions.id, ids))
    : [];
  const withdrawn = ids.length
    ? await db.select({ chainId: listings.chainId, tokenId: listings.tokenId, at: listings.withdrawnAt, reason: listings.withdrawnReason }).from(listings).where(inArray(listings.submissionId, ids))
    : [];
  const sdgOf = new Map(subs.map((s) => [s.id, sdgNumbers((s.tags as { sdg?: unknown } | null)?.sdg)]));
  return NextResponse.json(
    {
      wallet: p.wallet,
      points: p.points,
      levels: p.levels,
      nextUp: p.nextUp,
      areasOpened: p.areasOpened,
      trwiCount: p.trwiCount,
      editionsHeld: p.editionsHeld,
      editionsRetired: p.editionsRetired,
      badges: p.badges,
      impactBadges: p.impactBadges,
      closest: p.closest,
      units: p.units,
      streak: p.streak,
      updatedAt: p.updatedAt,
      collection: p.holdings.map((h) => {
        const w = withdrawn.find((x) => x.chainId === h.chainId && String(x.tokenId) === h.tokenId && x.at);
        return {
          chainId: h.chainId,
          network: h.network,
          tokenContract: h.tokenContract.toLowerCase(),
          tokenId: h.tokenId,
          submissionId: h.submissionId,
          title: h.title,
          domain: h.domain,
          proofLevel: h.proofLevel,
          editionsHeld: h.editionsHeld,
          editionsRetired: h.editionsRetired,
          maxEditions: h.maxEditions,
          own: h.ownImpact,
          withdrawn: h.withdrawn,
          withdrawnAt: w?.at ?? null,
          withdrawnReason: w?.reason ?? null,
          points: h.points,
          pointsPerEdition: h.pointsPerEdition,
          sdgs: h.submissionId ? (sdgOf.get(h.submissionId) ?? []) : [],
          tokenUrl: h.tokenUrl,
          units: p.unitsByToken[`${h.chainId}:${h.tokenContract.toLowerCase()}:${h.tokenId}`] ?? [],
          lastBought: p.lastBought[`${h.chainId}:${h.tokenContract.toLowerCase()}:${h.tokenId}`] ?? null,
        };
      }),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
