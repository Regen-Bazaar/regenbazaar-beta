import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { recordCursors } from "@rb/db/schema";
import { getDb } from "../../../../lib/db";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";

export const runtime = "nodejs";

// GET /api/watch/status — read only, public, for the outside watcher. How long ago the oldest purchase-record cursor of
// each network was last advanced by a successful read (seconds, measured by the database clock). A stopped recorder
// shows as a growing number; the answer itself also tells the watcher that the site and its database are up.
export async function GET(req: Request) {
  if (!rateLimit(`watch-status:${clientIp(req)}`, 120, 60_000)) return NextResponse.json({ error: "slow down" }, { status: 429 });
  const db = await getDb();
  const rows = await db
    .select({
      chainId: recordCursors.chainId,
      ageSec: sql<number>`floor(extract(epoch from (now() - min(${recordCursors.updatedAt}))))::int`,
    })
    .from(recordCursors)
    .groupBy(recordCursors.chainId);
  return NextResponse.json(
    { recorder: rows.map((r) => ({ chainId: r.chainId, ageSec: Number(r.ageSec) })) },
    { headers: { "cache-control": "no-store" } },
  );
}
