import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { membershipsOf } from "../../../../../lib/partner-members";
import { loadCabinet } from "../../../../../lib/partner-cabinet";
import { salesCsv } from "../../../../../lib/partner-sales-csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

// GET /api/partner/<id>/purchases — "Sales and payouts" as a CSV file, for an active member of that partner only.
// Same answers as the cabinet: 401 without a sign-in, one 404 for "no such partner" and "not your partner".
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401, headers: NO_STORE });
  const { id } = await ctx.params;
  const mine = (await membershipsOf(db, wallet)).find((m) => m.partnerId === id.toLowerCase());
  const cabinet = mine ? await loadCabinet(db, mine.partnerId) : null;
  if (!mine || !cabinet) return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  // The purchase record could not be read in full: no file rather than a wrong one.
  if (!cabinet.sales) return NextResponse.json({ error: "the purchases cannot be read just now" }, { status: 503, headers: NO_STORE });
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(salesCsv(cabinet.sales.purchases), {
    headers: {
      ...NO_STORE,
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="regen-bazaar-purchases-${mine.partnerId.slice(0, 8)}-${day}.csv"`,
      "x-content-type-options": "nosniff",
    },
  });
}
