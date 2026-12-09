import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { sameOrigin } from "../../../../../lib/validator-auth";
import { rateLimit } from "../../../../../lib/rate-limit";
import { ownerProfile } from "../../../../../lib/partner-profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/partner/<id>/profile { action: "save" | "withdraw", description, website, countries, checksText } — an owner
// sends the public page for reading or takes the waiting changes back. Nothing is public until an admin approves.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401 });
  if (!rateLimit(`pprofile:${wallet}`, 30, 3_600_000)) return NextResponse.json({ error: "too many attempts, please try again later" }, { status: 429 });
  const { id } = await ctx.params;
  const r = await ownerProfile(db, id.toLowerCase(), wallet, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status });
}
