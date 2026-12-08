import { NextResponse } from "next/server";
import { getDb } from "../../../lib/db";
import { creatorSessionWallet } from "../../../lib/creator-auth";
import { membershipsOf } from "../../../lib/partner-members";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

// GET /api/partner — the partners the signed-in wallet is a member of (creator sign-in). An empty list is the
// answer for every other wallet.
export async function GET(req: Request) {
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401, headers: NO_STORE });
  return NextResponse.json({ wallet, partners: await membershipsOf(db, wallet) }, { headers: NO_STORE });
}
