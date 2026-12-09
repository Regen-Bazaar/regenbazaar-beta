import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { sameOrigin } from "../../../../../lib/validator-auth";
import { rateLimit } from "../../../../../lib/rate-limit";
import { askStop, cancelChange, requestChange } from "../../../../../lib/partner-wallet";
import { fields } from "../../../../../lib/partner-answer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/partner/<id>/wallet { action: "request" | "cancel" | "stop_ask", ... } — an owner asks to change the payout
// wallet (signed, the new wallet proves control), takes the ask back, or asks an admin to stop the sales of impacts that
// pay a lost wallet. An admin confirms; the change starts 48 hours after the ask.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401 });
  if (!rateLimit(`pwallet:${wallet}`, 20, 3_600_000)) return NextResponse.json({ error: "too many attempts, please try again later" }, { status: 429 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const action = fields(body).action;
  const r = action === "request" ? await requestChange(db, id.toLowerCase(), wallet, body) : action === "cancel" ? await cancelChange(db, id.toLowerCase(), wallet, body) : action === "stop_ask" ? await askStop(db, id.toLowerCase(), wallet, body) : { status: 422, body: { error: "choose request, cancel or stop_ask" } };
  return NextResponse.json(r.body, { status: r.status });
}
