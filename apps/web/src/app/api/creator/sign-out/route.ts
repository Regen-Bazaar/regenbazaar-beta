import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { sameOrigin } from "../../../../lib/validator-auth";
import { endCreatorSession, creatorCookie } from "../../../../lib/creator-auth";

export const runtime = "nodejs";

// POST /api/creator/sign-out — ends this browser's creator session.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  await endCreatorSession(await getDb(), req);
  const res = NextResponse.json({ ok: true });
  res.headers.append("set-cookie", creatorCookie("", 0));
  return res;
}
