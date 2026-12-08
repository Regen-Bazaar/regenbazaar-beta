import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { offeredPartners } from "../../../../lib/partner-claim";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/partners/offered — public partners; `open` says which can be named on a new impact now.
export async function GET() {
  return NextResponse.json(await offeredPartners(await getDb()), { headers: { "cache-control": "no-store" } });
}
