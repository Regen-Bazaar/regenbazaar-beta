import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { requireActor } from "../../../../../lib/validator-auth";
import { logAction } from "../../../../../lib/action-log";
import { checkTeamAction } from "../../../../../lib/action-signature";
import { cleanReason } from "../../../../../lib/partner-state";
import { decideProfile } from "../../../../../lib/partner-profile";
import { isUuid } from "../../../../../lib/uuid";

export const runtime = "nodejs";

// POST /api/partners/<id>/profile { decision: "approve" | "refuse", reason, signed } — an admin reads the owners' changes to
// the public page and publishes them, or refuses them with a reason the owners read.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "invalid json" }, { status: 400 });
  const decision = body.decision;
  if (decision !== "approve" && decision !== "refuse") return NextResponse.json({ error: "decision must be approve or refuse" }, { status: 422 });
  const clean = await cleanReason(body.reason, decision === "refuse");
  if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 422 });
  const signed = await checkTeamAction(a.actor, body.signed, { action: decision === "approve" ? "partner_profile_approve" : "partner_profile_refuse", partnerId: id, reason: clean.reason ?? "" });
  if (!signed.ok) return signed.response;
  const db = await getDb();
  const done = await decideProfile(db, id.toLowerCase(), decision, { wallet: a.actor.wallet ?? null, name: a.actor.name ?? null }, clean.reason ?? "");
  if (done.status === 200) await logAction(db, a.actor, { action: decision === "approve" ? "partner_profile_approve" : "partner_profile_refuse", objectType: "partner", objectId: id.toLowerCase(), note: clean.reason, signed: signed.signed });
  return NextResponse.json(done.body, { status: done.status });
}
