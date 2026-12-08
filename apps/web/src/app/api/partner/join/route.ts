import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { creatorSessionWallet } from "../../../../lib/creator-auth";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { sameOrigin } from "../../../../lib/validator-auth";
import { findInvite } from "../../../../lib/partner-invites";
import { checkSafe, probe, saleNetworks } from "../../../../lib/partner-safe";

export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" };

// POST /api/partner/join {t} — what the join page shows for a link. POST, so the link value is not in a request line.
// Before sign-in only the partner's name, logo and share are told; a link that no longer works tells less.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  if (!rateLimit(`join:${clientIp(req)}`, 120, 3_600_000)) return NextResponse.json({ error: "too many attempts, try again later" }, { status: 429 });
  const body = (await req.json().catch(() => null)) as { t?: unknown } | null;
  const db = await getDb();
  const found = await findInvite(db, body?.t);
  if (!found) return NextResponse.json({ state: "unknown" }, { headers: NO_STORE });
  const { invite, partner, state } = found;
  const wallet = await creatorSessionWallet(db, req);
  if (state !== "open") {
    return NextResponse.json({ state, expiresAt: invite.expiresAt.toISOString(), usedByYou: !!wallet && invite.usedBy === wallet }, { headers: NO_STORE });
  }
  const existing = partner.status !== "invited";
  // A working partner: the wallet on its record is shown and cannot be changed here.
  let recordWallet: { address: string; safe: boolean; refusal: string | null } | null = null;
  if (existing && wallet) {
    const networks = await saleNetworks(db, partner.id);
    const safe = await probe.current.hasCode(networks[0], partner.payoutAddress).catch(() => false);
    let refusal: string | null = null;
    if (safe) {
      const check = await checkSafe(partner.payoutAddress, wallet, networks);
      if (!check.ok) refusal = check.reason === "unanswered" ? `We could not check the wallet on your record: ${check.network} did not answer.` : `The wallet on your record is a shared wallet (Safe). Sign in with one of its owners.`;
    }
    recordWallet = { address: partner.payoutAddress, safe, refusal };
  }
  return NextResponse.json(
    { state, wallet, partner: { id: partner.id, name: partner.name, logoPath: partner.logoPath, feeBps: partner.feeBps, existing }, recordWallet },
    { headers: NO_STORE },
  );
}
