import { NextResponse } from "next/server";
import { getDb } from "../../../lib/db";
import { clientIp, rateLimit } from "../../../lib/rate-limit";
import { creatorProgress } from "../../../lib/purchase-record/progress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/creator-progress?wallet=0x… — a creator's levels and badges. Creators are public, and every number
// here comes from listed impacts and on-chain sales; nothing about drafts, rejections or payments.
export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) return NextResponse.json({ error: "not a wallet address" }, { status: 400 });
  if (!rateLimit(`creator-progress:${clientIp(req)}`, 60, 60_000)) return NextResponse.json({ error: "too many requests, try again in a minute" }, { status: 429 });
  const c = await creatorProgress(await getDb(), wallet);
  return NextResponse.json(
    { wallet: c.wallet, points: c.points, levels: c.levels, nextUp: c.nextUp, badges: c.badges, impactBadges: c.impactBadges, units: c.units, verifiedImpacts: c.verifiedImpacts, buyers: c.buyers, updatedAt: c.updatedAt },
    { headers: { "cache-control": "no-store" } },
  );
}
