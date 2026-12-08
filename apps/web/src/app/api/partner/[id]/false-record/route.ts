import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { sameOrigin } from "../../../../../lib/validator-auth";
import { rateLimit } from "../../../../../lib/rate-limit";
import { reportFalseRecord } from "../../../../../lib/partner-answer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/partner/<id>/false-record { submissionId, text } — a note to the validators about one of the partner's
// impacts. It withdraws nothing and changes no sale.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401 });
  if (!rateLimit(`pfalse:${wallet}`, 5, 3_600_000)) return NextResponse.json({ error: "too many messages, please try again later" }, { status: 429 });
  const { id } = await ctx.params;
  const r = await reportFalseRecord(db, id.toLowerCase(), wallet, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status });
}
