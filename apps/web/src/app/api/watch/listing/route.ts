import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { impactAttestations, listings } from "@rb/db/schema";
import { getDb } from "../../../../lib/db";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";

export const runtime = "nodejs";

// GET /api/watch/listing?chain=<id>&uid=<0x…64 hex> — read only, public, for the outside watcher (Cloudflare Worker).
// Answers one question: does the site know this on-chain impact record, and is it listed? Nothing private is returned.
export async function GET(req: Request) {
  if (!rateLimit(`watch-listing:${clientIp(req)}`, 120, 60_000)) return NextResponse.json({ error: "slow down" }, { status: 429 });
  const q = new URL(req.url).searchParams;
  const chainId = Number(q.get("chain"));
  const uid = (q.get("uid") ?? "").toLowerCase();
  if (!Number.isInteger(chainId) || chainId <= 0 || !/^0x[0-9a-f]{64}$/.test(uid)) return NextResponse.json({ error: "bad request" }, { status: 422 });
  const db = await getDb();
  const [row] = await db
    .select({ submissionId: listings.submissionId, onSaleFrom: listings.onSaleFrom, createdAt: listings.createdAt })
    .from(listings)
    .where(and(eq(listings.chainId, chainId), sql`lower(${listings.easUid}) = ${uid}`))
    .limit(1);
  let siteMade = !!row;
  if (!row) {
    const [att] = await db
      .select({ id: impactAttestations.id })
      .from(impactAttestations)
      .where(and(eq(impactAttestations.chainId, chainId), sql`lower(${impactAttestations.easUid}) = ${uid}`))
      .limit(1);
    siteMade = !!att;
  }
  return NextResponse.json(
    row
      ? { listed: true, siteMade: true, submissionId: row.submissionId, onSaleFrom: row.onSaleFrom ? row.onSaleFrom.toISOString() : null }
      : { listed: false, siteMade },
    { headers: { "cache-control": "no-store" } },
  );
}
