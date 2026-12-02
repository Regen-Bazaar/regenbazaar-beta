import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { consumeNonce, sameOrigin } from "../../../../lib/validator-auth";
import { checkCreatorSignIn, createCreatorSession, creatorCookie } from "../../../../lib/creator-auth";

export const runtime = "nodejs";

const REFUSED = { error: "sign-in refused" }; // one neutral message for every reason

// POST /api/creator/sign-in { message, signature } — proves control of a payout wallet. Nothing goes on-chain. Any
// wallet may sign in: what it then sees is limited to the impacts paid to it. Attempts are limited per address and hour.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json(REFUSED, { status: 403 });
  if (!rateLimit(`csignin:${clientIp(req)}`, 20, 3_600_000)) return NextResponse.json({ error: "too many attempts, try again later" }, { status: 429 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const { message, signature } = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  if (typeof message !== "string" || message.length > 1000 || typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    return NextResponse.json(REFUSED, { status: 401 });
  }
  const check = await checkCreatorSignIn(message, signature);
  if (!check.ok) return NextResponse.json(REFUSED, { status: 401 });
  if (!(await consumeNonce(check.nonce))) return NextResponse.json(REFUSED, { status: 401 });
  const db = await getDb();
  const token = await createCreatorSession(db, check.wallet);
  const res = NextResponse.json({ ok: true, wallet: check.wallet });
  res.headers.append("set-cookie", creatorCookie(token));
  return res;
}
