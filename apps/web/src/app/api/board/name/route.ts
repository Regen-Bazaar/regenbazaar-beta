import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { nameProblem, tidyName } from "../../../../lib/board-constants";
import { boardSessionProfile } from "../../../../lib/board-auth";
import { nameIsFree } from "../../../../lib/board-profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/board/name?name=… — can this name be shown, and is it free. Says nothing about who holds a name.
export async function GET(req: Request) {
  if (!rateLimit(`bname:${clientIp(req)}`, 120, 3_600_000)) return NextResponse.json({ error: "too many requests, try again later" }, { status: 429 });
  const name = tidyName((new URL(req.url).searchParams.get("name") ?? "").slice(0, 80));
  const problem = nameProblem(name);
  if (problem) return NextResponse.json({ free: false, problem }, { headers: { "cache-control": "no-store" } });
  const db = await getDb();
  const mine = await boardSessionProfile(db, req);
  const free = await nameIsFree(db, name, mine?.wallet);
  return NextResponse.json({ free, problem: free ? null : "This name is taken. Choose another one." }, { headers: { "cache-control": "no-store" } });
}
