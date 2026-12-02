import { NextResponse } from "next/server";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { issueNonce, sameOrigin } from "../../../../lib/validator-auth";

export const runtime = "nodejs";

// POST /api/board/nonce — a one-time number for the message a buyer signs to join or manage the boards.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  if (!rateLimit(`bnonce:${clientIp(req)}`, 30, 3_600_000)) return NextResponse.json({ error: "too many attempts, try again later" }, { status: 429 });
  return NextResponse.json({ nonce: await issueNonce() });
}
