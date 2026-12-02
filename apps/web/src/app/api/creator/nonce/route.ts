import { NextResponse } from "next/server";
import { lt } from "drizzle-orm";
import { authNonces } from "@rb/db/schema";
import { getDb } from "../../../../lib/db";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { issueNonce, sameOrigin } from "../../../../lib/validator-auth";

export const runtime = "nodejs";

// POST /api/creator/nonce — a one-time sign-in number for creator sign-in (valid 5 minutes, usable once).
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "sign-in refused" }, { status: 403 });
  if (!rateLimit(`cnonce:${clientIp(req)}`, 30, 3_600_000)) return NextResponse.json({ error: "too many attempts, try again later" }, { status: 429 });
  const db = await getDb();
  await db.delete(authNonces).where(lt(authNonces.createdAt, new Date(Date.now() - 24 * 3600_000)));
  return NextResponse.json({ nonce: await issueNonce() });
}
