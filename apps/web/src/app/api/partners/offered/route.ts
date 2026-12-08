import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { offeredPartners } from "../../../../lib/partner-claim";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/partners/offered — public: the partners an impact can name now (active and public only).
export async function GET() {
  return NextResponse.json(await offeredPartners(await getDb()), { headers: { "cache-control": "no-store" } });
}
