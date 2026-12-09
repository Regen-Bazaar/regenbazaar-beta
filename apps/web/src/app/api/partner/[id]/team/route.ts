import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { sameOrigin } from "../../../../../lib/validator-auth";
import { rateLimit } from "../../../../../lib/rate-limit";
import { ownerTeam } from "../../../../../lib/partner-team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/partner/<id>/team { action: "add" | "remove", wallet, name, role, nonce, signature } — an owner adds a member or
// owner, or removes a member, signed with the owner's wallet. Only an admin removes an owner.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401 });
  if (!rateLimit(`pteam:${wallet}`, 30, 3_600_000)) return NextResponse.json({ error: "too many attempts, please try again later" }, { status: 429 });
  const { id } = await ctx.params;
  const r = await ownerTeam(db, id.toLowerCase(), wallet, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status });
}
