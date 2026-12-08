import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { requireActor } from "../../../../lib/validator-auth";
import { listApplications } from "../../../../lib/partner-applications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/partners/applications — the queue. Admins only: it holds the applicants' contacts.
export async function GET(req: Request) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  return NextResponse.json(await listApplications(await getDb()), { headers: { "cache-control": "no-store" } });
}
