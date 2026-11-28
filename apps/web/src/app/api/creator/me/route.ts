import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { creatorSessionWallet } from "../../../../lib/creator-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/creator/me — which wallet this browser has proven, if any.
export async function GET(req: Request) {
  return NextResponse.json({ wallet: await creatorSessionWallet(await getDb(), req) }, { headers: { "cache-control": "no-store" } });
}
