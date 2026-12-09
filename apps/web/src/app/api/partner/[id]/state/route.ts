import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { sameOrigin } from "../../../../../lib/validator-auth";
import { rateLimit } from "../../../../../lib/rate-limit";
import { ownerMove } from "../../../../../lib/partner-owner-move";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/partner/<id>/state { action: "pause" | "end" | "cancel_end", reason, nonce, signature } — an owner pauses new
// impacts, asks for the end, or takes that ask back. Pause and end are signed by the owner's own wallet.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401 });
  if (!rateLimit(`pstate:${wallet}`, 20, 3_600_000)) return NextResponse.json({ error: "too many attempts, please try again later" }, { status: 429 });
  const { id } = await ctx.params;
  const r = await ownerMove(db, id.toLowerCase(), wallet, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status });
}
