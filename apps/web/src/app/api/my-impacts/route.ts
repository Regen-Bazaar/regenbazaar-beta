import { NextResponse } from "next/server";
import { getDb } from "../../../lib/db";
import { creatorSessionWallet } from "../../../lib/creator-auth";
import { creatorImpacts } from "../../../lib/creator-screen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/my-impacts — every impact paid to the signed-in wallet: status track, sales, the creator's share of
// payments, a validator's question or refusal. Only for the wallet this browser proved with creator sign-in.
export async function GET(req: Request) {
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in with your payout wallet" }, { status: 401 });
  return NextResponse.json({ wallet, impacts: await creatorImpacts(db, wallet) }, { headers: { "cache-control": "no-store" } });
}
