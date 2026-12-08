import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { requireActor } from "../../../../../lib/validator-auth";
import { declineApplication, markRead, REASON_MAX, REASON_MIN } from "../../../../../lib/partner-applications";
import { isUuid } from "../../../../../lib/uuid";

export const runtime = "nodejs";

// POST /api/partners/applications/<id> {action: "read"} | {action: "decline", reason} — admins only. Inviting goes
// through /api/partners/invite with the application's id.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { action?: unknown; reason?: unknown } | null;
  const db = await getDb();
  if (body?.action === "read") {
    await markRead(db, id, a.actor);
    return NextResponse.json({ ok: true });
  }
  if (body?.action !== "decline") return NextResponse.json({ error: "choose what to do" }, { status: 422 });
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    return NextResponse.json({ error: `write the reason, ${REASON_MIN} to ${REASON_MAX} characters: the applicant reads it` }, { status: 422 });
  }
  if (!(await declineApplication(db, id, a.actor, reason))) return NextResponse.json({ error: "this application is already answered" }, { status: 409 });
  return NextResponse.json({ ok: true });
}
