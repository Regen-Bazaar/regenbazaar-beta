import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { creatorSessionWallet } from "../../../../lib/creator-auth";
import { membershipsOf } from "../../../../lib/partner-members";
import { loadCabinet } from "../../../../lib/partner-cabinet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
// One answer for "no such partner" and "not your partner", so ids tell nothing.
const NOT_FOUND = { error: "not found" };

// GET /api/partner/<id> — one partner's cabinet, for its active members only. Membership is read on every request.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401, headers: NO_STORE });
  const { id } = await ctx.params;
  const mine = (await membershipsOf(db, wallet)).find((m) => m.partnerId === id.toLowerCase());
  const cabinet = mine ? await loadCabinet(db, mine.partnerId) : null;
  if (!mine || !cabinet) return NextResponse.json(NOT_FOUND, { status: 404, headers: NO_STORE });
  return NextResponse.json({ wallet, role: mine.role, ...cabinet }, { headers: NO_STORE });
}
