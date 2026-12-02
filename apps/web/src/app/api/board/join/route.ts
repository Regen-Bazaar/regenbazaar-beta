import { NextResponse } from "next/server";
import { moderate } from "@rb/pipeline";
import { getDb } from "../../../../lib/db";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { consumeNonce, sameOrigin } from "../../../../lib/validator-auth";
import { boardCookie, checkBoardMessage, startBoardSession } from "../../../../lib/board-auth";
import { nameProblem, tidyName } from "../../../../lib/board-constants";
import { joinBoard, nameIsFree, profileOfWallet } from "../../../../lib/board-profile";

export const runtime = "nodejs";

const REFUSED = { error: "The signature was not accepted. Try again." };

// POST /api/board/join { message, signature, name? } — the wallet's own signature. A wallet already on the boards
// gets its session back (another browser); a new one joins under `name`. Nothing goes on-chain.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json(REFUSED, { status: 403 });
  if (!rateLimit(`bjoin:${clientIp(req)}`, 20, 3_600_000)) return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const { message, signature, name } = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  if (typeof message !== "string" || message.length > 1000 || typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    return NextResponse.json(REFUSED, { status: 401 });
  }
  const check = await checkBoardMessage(message, signature);
  if (!check.ok) return NextResponse.json(REFUSED, { status: 401 });
  if (!(await consumeNonce(check.nonce))) return NextResponse.json(REFUSED, { status: 401 });

  const db = await getDb();
  let profile = await profileOfWallet(db, check.wallet);
  if (!profile) {
    if (typeof name !== "string" || !name.trim()) return NextResponse.json({ joined: false });
    const shown = tidyName(name.slice(0, 80));
    const problem = nameProblem(shown);
    if (problem) return NextResponse.json({ error: problem }, { status: 422 });
    if (!(await nameIsFree(db, shown))) return NextResponse.json({ error: "This name is taken. Choose another one." }, { status: 409 });
    // A public name goes through the same content check as the other public forms.
    const verdict = await moderate(`Display name on a public board: ${shown}`);
    if (!verdict.allowed) return NextResponse.json({ error: "This name cannot be shown. Choose another one." }, { status: 422 });
    const r = await joinBoard(db, check.wallet, shown);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    profile = await profileOfWallet(db, check.wallet);
  }
  if (!profile) return NextResponse.json({ error: "Joining failed. Try again." }, { status: 500 });
  const token = await startBoardSession(db, check.wallet);
  const res = NextResponse.json({ joined: true, name: profile.displayName, key: profile.nameKey, since: profile.joinedAt });
  res.headers.append("set-cookie", boardCookie(token));
  return res;
}
