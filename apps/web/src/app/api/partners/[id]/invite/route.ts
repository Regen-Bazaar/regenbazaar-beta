import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { zeroAddress } from "viem";
import { partnerMembers, partners } from "@rb/db/schema";
import { getDb } from "../../../../../lib/db";
import { requireActor } from "../../../../../lib/validator-auth";
import { logAction } from "../../../../../lib/action-log";
import { checkTeamAction } from "../../../../../lib/action-signature";
import { makeInvite } from "../../../../../lib/partner-invites";
import { isUuid } from "../../../../../lib/uuid";

export const runtime = "nodejs";

// POST /api/partners/<id>/invite — "Make invitation link" for a record that exists. The earlier link stops working.
// For a partner that signed but is not activated, the new link starts the acceptance over (another wallet can be
// named). For a working partner nothing about it changes: its payout wallet signs on the join page.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "partner not found" }, { status: 404 });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const db = await getDb();
  const [partner] = await db.select({ id: partners.id, status: partners.status }).from(partners).where(eq(partners.id, id)).limit(1);
  if (!partner) return NextResponse.json({ error: "partner not found" }, { status: 404 });
  if (!["invited", "accepted", "active", "closed"].includes(partner.status)) {
    return NextResponse.json({ error: "no link can be made for this partner now" }, { status: 409 });
  }
  const signed = await checkTeamAction(a.actor, body.signed, { action: "partner_invite_link", partnerId: partner.id });
  if (!signed.ok) return signed.response;
  if (!signed.signed) return NextResponse.json({ error: "confirm this action with your wallet signature" }, { status: 401 });
  const wallet = signed.signed.wallet;

  const link = await db.transaction(async (tx) => {
    if (partner.status === "accepted") {
      const [back] = await tx
        .update(partners)
        .set({ status: "invited", accepted: null, termsVersion: null, payoutAddress: zeroAddress })
        .where(and(eq(partners.id, partner.id), eq(partners.status, "accepted")))
        .returning({ id: partners.id });
      if (!back) return null;
      await tx.update(partnerMembers).set({ removedAt: new Date() }).where(and(eq(partnerMembers.partnerId, partner.id), isNull(partnerMembers.removedAt)));
    }
    return makeInvite(tx, partner.id, wallet);
  });
  if (!link) return NextResponse.json({ error: "this partner changed meanwhile. Reload the page." }, { status: 409 });
  await logAction(db, a.actor, {
    action: "partner_invite",
    objectType: "partner",
    objectId: partner.id,
    before: { status: partner.status },
    after: { expiresAt: link.expiresAt },
    signed: signed.signed,
  });
  return NextResponse.json({ link }, { status: 201, headers: { "cache-control": "no-store" } });
}
