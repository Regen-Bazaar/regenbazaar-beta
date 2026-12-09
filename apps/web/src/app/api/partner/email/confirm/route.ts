import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { sameOrigin } from "../../../../../lib/validator-auth";
import { rateLimit } from "../../../../../lib/rate-limit";
import { confirmAddress } from "../../../../../lib/member-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/partner/email/confirm { token } — the button on the page the mailed link opens. The signed-in wallet must be
// the one that gave the address; the link works once, for 24 hours. A GET does nothing, so a mail scanner confirms nothing.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401, headers: { "cache-control": "no-store" } });
  if (!rateLimit(`pemailc:${wallet}`, 10, 3_600_000)) return NextResponse.json({ error: "too many attempts, please try again later" }, { status: 429 });
  const body = (await req.json().catch(() => null)) as { token?: unknown } | null;
  const r = await confirmAddress(db, wallet, body?.token);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
