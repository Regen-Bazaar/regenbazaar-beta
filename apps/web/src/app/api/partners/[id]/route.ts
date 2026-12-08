import { NextResponse } from "next/server";
import { partners } from "@rb/db/schema";
import { eq } from "drizzle-orm";
import { getDb } from "../../../../lib/db";
import { requireActor } from "../../../../lib/validator-auth";
import { logAction } from "../../../../lib/action-log";
import { checkTeamAction } from "../../../../lib/action-signature";
import { isUuid } from "../../../../lib/uuid";

export const runtime = "nodejs";

// PATCH /api/partners/<id> — pause or resume a partner. Name, address and share are not editable:
// a paused partner's lots stop selling until resumed or detached.
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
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
  if (typeof body.active !== "boolean") return NextResponse.json({ error: "active (true/false) is required" }, { status: 422 });
  const db = await getDb();
  const [before] = await db.select({ active: partners.active, status: partners.status }).from(partners).where(eq(partners.id, id)).limit(1);
  if (!before) return NextResponse.json({ error: "partner not found" }, { status: 404 });
  // Only activation (with the partner's signature on record) turns an invitation into a partner.
  if (before.status === "invited" || before.status === "accepted") return NextResponse.json({ error: "this partner has not been activated yet" }, { status: 409 });
  // A pause stops the sales of every impact the partner is attached to: the admin's wallet signs it, like the creation.
  const action = body.active ? "partner_resume" : "partner_pause";
  const signed = await checkTeamAction(a.actor, body.signed, { action, partnerId: id.toLowerCase() });
  if (!signed.ok) return signed.response;
  const [updated] = await db.update(partners).set({ active: body.active, status: body.active ? "active" : "suspended" }).where(eq(partners.id, id)).returning();
  if (!updated) return NextResponse.json({ error: "partner not found" }, { status: 404 });
  await logAction(db, a.actor, {
    action,
    objectType: "partner",
    objectId: id,
    before: { active: before.active },
    after: { active: updated.active },
    signed: signed.signed,
  });
  return NextResponse.json(updated);
}
