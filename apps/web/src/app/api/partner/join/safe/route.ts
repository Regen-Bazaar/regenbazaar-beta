import { NextResponse } from "next/server";
import { isAddress, zeroAddress } from "viem";
import { getDb } from "../../../../../lib/db";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { clientIp, rateLimit } from "../../../../../lib/rate-limit";
import { findInvite } from "../../../../../lib/partner-invites";
import { checkSafe, safeRefusal, saleNetworks } from "../../../../../lib/partner-safe";

export const runtime = "nodejs";

// POST /api/partner/join/safe {t, address} — the Safe check as the partner types it. The same check runs again when
// the terms are accepted and when an admin activates.
export async function POST(req: Request) {
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in first" }, { status: 401 });
  if (!rateLimit(`joinsafe:${clientIp(req)}`, 40, 3_600_000)) return NextResponse.json({ error: "too many attempts, try again later" }, { status: 429 });
  const body = (await req.json().catch(() => null)) as { t?: unknown; address?: unknown } | null;
  const found = await findInvite(db, body?.t);
  if (!found || found.state !== "open") return NextResponse.json({ error: "this link no longer works" }, { status: 410 });
  const address = typeof body?.address === "string" ? body.address.trim().toLowerCase() : "";
  if (!isAddress(address, { strict: false }) || address === zeroAddress) return NextResponse.json({ error: "enter a full wallet address" }, { status: 422 });
  const check = await checkSafe(address, wallet, await saleNetworks(db, found.partner.id));
  if (check.ok) return NextResponse.json({ ok: true, networks: check.networks, owners: check.owners });
  return NextResponse.json({ ok: false, again: check.reason === "unanswered", error: safeRefusal(check, wallet) });
}
