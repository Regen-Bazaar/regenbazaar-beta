import { NextResponse } from "next/server";
import { moderate } from "@rb/pipeline";
import { getDb } from "../../../../lib/db";
import { creatorSessionWallet } from "../../../../lib/creator-auth";
import { sameOrigin } from "../../../../lib/validator-auth";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { createRunRecorder } from "../../../../lib/ai-runs";
import { applicantState, sendApplication } from "../../../../lib/partner-applications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The same limits as for submissions.
const PER_IP_PER_HOUR = 5;
const GLOBAL_PER_HOUR = 60;

const NO_STORE = { "cache-control": "no-store" };

// GET /api/partner/apply — the signed-in applicant's own application and team.
export async function GET(req: Request) {
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401, headers: NO_STORE });
  return NextResponse.json(await applicantState(db, wallet), { headers: NO_STORE });
}

// POST /api/partner/apply — ask to become a partner. Sign-in first, so every application has a wallet behind it.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401 });
  if (!rateLimit(`apply:${clientIp(req)}`, PER_IP_PER_HOUR, 3_600_000) || !rateLimit("apply:all", GLOBAL_PER_HOUR, 3_600_000)) {
    return NextResponse.json({ code: "rate", error: "too many tries, please try again in an hour" }, { status: 429 });
  }
  const recorder = createRunRecorder();
  const r = await sendApplication(db, wallet, await req.json().catch(() => null), async (text) => (await moderate(text, { onRun: recorder.onRun })).allowed);
  await recorder.flush(db, null);
  return NextResponse.json(r.body, { status: r.status });
}
