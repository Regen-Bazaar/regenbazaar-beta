import { NextResponse } from "next/server";
import { moderate } from "@rb/pipeline";
import { getDb } from "../../../../lib/db";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { boardCookie, boardSessionProfile } from "../../../../lib/board-auth";
import { nameProblem, tidyName } from "../../../../lib/board-constants";
import { leaveBoard, nameIsFree, renameOnBoard } from "../../../../lib/board-profile";
import { buyerPlaces } from "../../../../lib/boards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "cache-control": "no-store" } };

// GET /api/board/me — the board profile of the browser that signed: its name and places. Never a wallet address,
// and nothing is answered about a wallet this browser has not proven.
export async function GET(req: Request) {
  const db = await getDb();
  const p = await boardSessionProfile(db, req);
  if (!p) return NextResponse.json({ joined: false }, NO_STORE);
  return NextResponse.json({ joined: true, name: p.displayName, key: p.nameKey, since: p.joinedAt, places: await buyerPlaces(db, p.nameKey) }, NO_STORE);
}

// PATCH /api/board/me { name } — change the shown name.
export async function PATCH(req: Request) {
  const db = await getDb();
  const p = await boardSessionProfile(db, req);
  if (!p) return NextResponse.json({ error: "Sign with your wallet first." }, { status: 401 });
  if (!rateLimit(`brename:${clientIp(req)}`, 10, 3_600_000)) return NextResponse.json({ error: "Too many changes. Try again later." }, { status: 429 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const raw = (body as { name?: unknown } | null)?.name;
  if (typeof raw !== "string") return NextResponse.json({ error: "Type a name." }, { status: 422 });
  const shown = tidyName(raw.slice(0, 80));
  const problem = nameProblem(shown);
  if (problem) return NextResponse.json({ error: problem }, { status: 422 });
  if (!(await nameIsFree(db, shown, p.wallet))) return NextResponse.json({ error: "This name is taken. Choose another one." }, { status: 409 });
  const verdict = await moderate(`Display name on a public board: ${shown}`);
  if (!verdict.allowed) return NextResponse.json({ error: "This name cannot be shown. Choose another one." }, { status: 422 });
  const r = await renameOnBoard(db, p.wallet, shown);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ joined: true, name: shown, key: shown.toLowerCase() });
}

// DELETE /api/board/me — leave: the profile and every board place are gone at once.
export async function DELETE(req: Request) {
  const db = await getDb();
  const p = await boardSessionProfile(db, req);
  if (!p) return NextResponse.json({ error: "Sign with your wallet first." }, { status: 401 });
  await leaveBoard(db, p.wallet);
  const res = NextResponse.json({ joined: false });
  res.headers.append("set-cookie", boardCookie("", 0));
  return res;
}
