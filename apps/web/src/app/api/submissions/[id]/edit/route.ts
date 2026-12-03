import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { rateLimit } from "../../../../../lib/rate-limit";
import { editForm, resubmit } from "../../../../../lib/resubmit";
import { readSignedReport } from "../../../../../lib/signed-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PER_WALLET_PER_HOUR = 5;
const noStore = { "cache-control": "no-store" };

// GET /api/submissions/<id>/edit — the creator's own rejected impact as a filled tokenize form.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in with your payout wallet" }, { status: 401, headers: noStore });
  const r = await editForm(db, id, wallet);
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}

// POST /api/submissions/<id>/edit { report, message, signature } — "Edit and send again": the corrected impact goes
// back to the validators. Needs creator sign-in and, like a first sending, the payout wallet's signature over the
// exact corrected report.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in with your payout wallet" }, { status: 401 });
  if (!rateLimit(`resub:${wallet}`, PER_WALLET_PER_HOUR, 3_600_000)) {
    return NextResponse.json({ error: "too many attempts, please try again later" }, { status: 429 });
  }
  const read = await readSignedReport(req, null); // the network is held to the impact's own in resubmit
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
  const r = await resubmit(db, id, wallet, read);
  return NextResponse.json(r.body, { status: r.status });
}
