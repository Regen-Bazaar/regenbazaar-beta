import { NextResponse } from "next/server";
import { partners } from "@rb/db/schema";
import { eq } from "drizzle-orm";
import { getDb } from "../../../../lib/db";
import { requireActor } from "../../../../lib/validator-auth";
import { logActionIn, type LogAction } from "../../../../lib/action-log";
import { checkTeamAction } from "../../../../lib/action-signature";
import { cleanReason, applyMove, isMove, type Move } from "../../../../lib/partner-state";
import { isUuid } from "../../../../lib/uuid";
import type { TeamAction } from "../../../../lib/validator-constants";

export const runtime = "nodejs";

// PATCH /api/partners/<id> { move, reason, signed } — an admin moves a partner between its states (3.1): close (no new
// impacts), reopen, suspend (the emergency stop, sales stop), resume (lift the stop), end (for good). Name, address and
// share are not editable. Every move carries the admin wallet's signature, and the reason (required for a suspension and
// an ending) is part of what is signed.
const LOG: Record<Move, LogAction> = { close: "partner_close", reopen: "partner_reopen", suspend: "partner_suspend", resume: "partner_resume", end: "partner_end" };
const NEEDS_REASON: Record<Move, boolean> = { close: false, reopen: false, suspend: true, resume: false, end: true };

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
  const db = await getDb();
  const [before] = await db.select({ id: partners.id }).from(partners).where(eq(partners.id, id)).limit(1);
  if (!before) return NextResponse.json({ error: "partner not found" }, { status: 404 });
  const move = body.move;
  if (!isMove(move)) return NextResponse.json({ error: "move must be close, reopen, suspend, resume or end" }, { status: 422 });
  const r = await cleanReason(body.reason, NEEDS_REASON[move]);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 422 });
  const reason = move === "reopen" || move === "resume" ? null : r.reason;
  const action: TeamAction =
    move === "close" || move === "suspend" || move === "end" ? { action: `partner_${move}`, partnerId: id, reason: reason ?? "" } : { action: move === "reopen" ? "partner_reopen" : "partner_resume", partnerId: id };
  const signed = await checkTeamAction(a.actor, body.signed, action);
  if (!signed.ok) return signed.response;
  const done = await applyMove(db, id, move, { wallet: a.actor.wallet ?? null, name: a.actor.name ?? (a.actor.via === "shared" ? "shared access code" : null), source: "admin" }, reason, async (tx, r) => {
    await logActionIn(tx, a.actor, {
    action: LOG[move],
    objectType: "partner",
    objectId: id,
    before: { status: r.before },
    after: { status: r.after },
    note: reason,
    signed: signed.signed,
  });
  });
  if (!done.ok) return NextResponse.json({ error: done.error }, { status: done.status });
  const [updated] = await db.select().from(partners).where(eq(partners.id, id)).limit(1);
  return NextResponse.json(updated);
}
