import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { creatorSessionWallet } from "../../../../lib/creator-auth";
import { sameOrigin } from "../../../../lib/validator-auth";
import { rateLimit } from "../../../../lib/rate-limit";
import { membershipsOf } from "../../../../lib/partner-members";
import { giveAddress, ownEmail, removeAddress, setSwitches } from "../../../../lib/member-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

async function who(req: Request): Promise<{ response: NextResponse } | { db: Awaited<ReturnType<typeof getDb>>; wallet: string }> {
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return { response: NextResponse.json({ error: "sign in first" }, { status: 401, headers: NO_STORE }) };
  // Only people on a partner's team keep an address here.
  if ((await membershipsOf(db, wallet)).length === 0) return { response: NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE }) };
  return { db, wallet };
}

// GET /api/partner/email — the signed-in person's own address and switches, nobody else's.
export async function GET(req: Request) {
  const w = await who(req);
  if ("response" in w) return w.response;
  return NextResponse.json(await ownEmail(w.db, w.wallet), { headers: NO_STORE });
}

// POST /api/partner/email { action: "give", email } | { action: "remove" } | { action: "switches", claims, profile, impacts }
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  const w = await who(req);
  if ("response" in w) return w.response;
  if (!rateLimit(`pemail:${w.wallet}`, 12, 3_600_000)) return NextResponse.json({ error: "too many attempts, please try again later" }, { status: 429 });
  const body = (await req.json().catch(() => null)) as { action?: string; email?: unknown } | null;
  const r =
    body?.action === "give" ? await giveAddress(w.db, w.wallet, body.email)
    : body?.action === "remove" ? await removeAddress(w.db, w.wallet)
    : body?.action === "switches" ? await setSwitches(w.db, w.wallet, body)
    : { status: 422, body: { error: "unknown action" } };
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE });
}
