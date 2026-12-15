import { NextResponse } from "next/server";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { listings, withdrawalRequests } from "@rb/db/schema";
import { getDb } from "../../../../../lib/db";
import { logAction } from "../../../../../lib/action-log";
import { clientIp, rateLimit } from "../../../../../lib/rate-limit";
import { creatorSessionWallet } from "../../../../../lib/creator-auth";
import { isUuid } from "../../../../../lib/uuid";
import { cancelVouchers } from "../../../../../lib/voucher-cancel";
import { networkByChainId } from "../../../../../lib/networks";

export const runtime = "nodejs";

// POST /api/listings/<id>/sales { action: "stop" | "resume" } — the creator's own pause (next-version 2.7 row 6).
// A site action: the voucher route stops signing purchase permissions while the listing is inactive; the contract,
// bought editions and points are untouched. Only the payout wallet, proven by creator sign-in, may do it. Resume
// works only on a pause the creator made, never on an admin's or a review pause, and not while a withdrawal
// request is open.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return NextResponse.json({ error: "sign in with your payout wallet" }, { status: 401 });
  if (!rateLimit(`sales:${clientIp(req)}`, 30, 600_000)) return NextResponse.json({ error: "too many attempts, try again later" }, { status: 429 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "listing not found" }, { status: 404 });
  let action: unknown;
  try {
    action = ((await req.json()) as { action?: unknown })?.action;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  if (action !== "stop" && action !== "resume") return NextResponse.json({ error: 'action must be "stop" or "resume"' }, { status: 422 });
  const [l] = await db.select().from(listings).where(eq(listings.id, id)).limit(1);
  // Same answer for "no such listing" and "not your listing": nothing tells another wallet that it exists.
  if (!l || l.beneficiary.toLowerCase() !== wallet) return NextResponse.json({ error: "listing not found" }, { status: 404 });
  if (l.withdrawnAt) return NextResponse.json({ error: "this impact was withdrawn" }, { status: 409 });
  const actor = { wallet };

  if (action === "stop") {
    if (!l.active) {
      // Already paused. If only an open withdrawal request holds the sale, the creator's Stop is recorded too, so a
      // rejected request does not put the sale back against their wish.
      if (l.pausedByRequestAt && !l.pausedByCreatorAt) {
        await db.update(listings).set({ pausedByCreatorAt: new Date() }).where(and(eq(listings.id, id), eq(listings.active, false), isNull(listings.pausedByCreatorAt), isNull(listings.withdrawnAt)));
        await logAction(db, null, { action: "creator_stop_sales", objectType: "listing", objectId: id, wallet: actor.wallet, before: { active: false }, after: { active: false } });
      }
      return NextResponse.json({ ok: true, active: false });
    }
    const [changed] = await db
      .update(listings)
      .set({ active: false, pausedByCreatorAt: new Date() })
      .where(and(eq(listings.id, id), eq(listings.active, true), isNull(listings.withdrawnAt)))
      .returning({ id: listings.id });
    if (changed) await logAction(db, null, { action: "creator_stop_sales", objectType: "listing", objectId: id, wallet: actor.wallet, before: { active: true }, after: { active: false } });
    // Generation 5: purchase permissions already signed stop working too (the ones left end by themselves within 10 minutes).
    const net = changed ? networkByChainId(l.chainId) : undefined;
    const voucherStop = net ? await cancelVouchers(net, l.tokenId) : null;
    return NextResponse.json({ ok: true, active: false, ...(voucherStop && !voucherStop.cancelled && "error" in voucherStop ? { openPermissionsEndWithin: "10 minutes" } : {}) });
  }

  if (l.active) return NextResponse.json({ ok: true, active: true });
  if (!l.pausedByCreatorAt) return NextResponse.json({ error: "sales were paused by Regen Bazaar, not by you; write to the validators" }, { status: 409 });
  const [open] = await db
    .select({ id: withdrawalRequests.id })
    .from(withdrawalRequests)
    .where(and(eq(withdrawalRequests.listingId, id), inArray(withdrawalRequests.status, ["open", "approving"])))
    .limit(1);
  if (open) return NextResponse.json({ error: "a validator asked for a review; sales stay paused until an admin decides" }, { status: 409 });
  const [changed] = await db
    .update(listings)
    .set({ active: true, pausedByCreatorAt: null })
    .where(and(eq(listings.id, id), eq(listings.active, false), isNotNull(listings.pausedByCreatorAt), isNull(listings.withdrawnAt)))
    .returning({ id: listings.id });
  if (changed) await logAction(db, null, { action: "creator_resume_sales", objectType: "listing", objectId: id, wallet: actor.wallet, before: { active: false }, after: { active: true } });
  return NextResponse.json({ ok: true, active: true });
}
