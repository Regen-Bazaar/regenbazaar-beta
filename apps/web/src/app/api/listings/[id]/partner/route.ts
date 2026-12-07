import { NextResponse } from "next/server";
import { listings } from "@rb/db/schema";
import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../../lib/db";
import { requireActor } from "../../../../../lib/validator-auth";
import { logAction } from "../../../../../lib/action-log";
import { isUuid } from "../../../../../lib/uuid";
import { DETACH_FIXED_REASON } from "../../../../../lib/partner-detach";

export const runtime = "nodejs";

// DELETE /api/listings/<id>/partner — detach the partner (impacts on the previous contracts only): later vouchers pay
// creator + platform only.
// A voucher signed in the last hour (DEADLINE_SECS) still carries the partner share until it expires.
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "listing not found" }, { status: 404 });
  const db = await getDb();
  const [before] = await db.select({ partnerId: listings.partnerId, contractGeneration: listings.contractGeneration }).from(listings).where(eq(listings.id, id)).limit(1);
  if (!before) return NextResponse.json({ error: "listing not found" }, { status: 404 });
  if (before.partnerId) {
    // Revision 4 fixes the partner in the attestation: a voucher without it would be refused by the contract.
    if (before.contractGeneration >= 4) return NextResponse.json({ error: DETACH_FIXED_REASON }, { status: 409 });
    // Conditional on the partner we read: an overlapping request that already detached it writes no second line.
    const [changed] = await db
      .update(listings)
      .set({ partnerId: null, partnerPayout: null })
      .where(and(eq(listings.id, id), eq(listings.partnerId, before.partnerId)))
      .returning({ id: listings.id });
    if (changed) await logAction(db, a.actor, { action: "partner_detach", objectType: "listing", objectId: id, before: { partnerId: before.partnerId }, after: { partnerId: null } });
  }
  return NextResponse.json({ ok: true });
}
