import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { partnerWallets } from "@rb/db/schema";
import { getDb } from "../../../../../lib/db";
import { requireActor } from "../../../../../lib/validator-auth";
import { logActionIn } from "../../../../../lib/action-log";
import { checkTeamAction } from "../../../../../lib/action-signature";
import { cleanReason } from "../../../../../lib/partner-state";
import { confirmChange, declineChange } from "../../../../../lib/partner-wallet";
import { isUuid } from "../../../../../lib/uuid";

export const runtime = "nodejs";

// POST /api/partners/<id>/wallet { requestId, decision: "confirm" | "decline", reason, signed } — an admin answers an
// owner's ask to change the payout wallet. Signed over exactly that request and wallet. An admin who is the asker's own
// wallet cannot confirm: a second person does.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const requestId = typeof body.requestId === "string" ? body.requestId.toLowerCase() : "";
  if (!isUuid(id) || !isUuid(requestId)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const db = await getDb();
  const [r] = await db.select().from(partnerWallets).where(and(eq(partnerWallets.id, requestId), eq(partnerWallets.partnerId, id.toLowerCase()))).limit(1);
  if (!r) return NextResponse.json({ error: "not found" }, { status: 404 });
  const decision = body.decision;
  if (decision !== "confirm" && decision !== "decline") return NextResponse.json({ error: "decision must be confirm or decline" }, { status: 422 });
  const clean = await cleanReason(body.reason, decision === "decline");
  if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 422 });
  const signed = await checkTeamAction(
    a.actor,
    body.signed,
    decision === "confirm"
      ? { action: "partner_wallet_confirm", partnerId: id, requestId, payoutAddress: r.address, network: r.network }
      : { action: "partner_wallet_decline", partnerId: id, requestId, reason: clean.reason ?? "" },
  );
  if (!signed.ok) return signed.response;
  const admin = { wallet: a.actor.wallet ?? null, name: a.actor.name ?? (a.actor.via === "shared" ? "shared access code" : null) };
  // The log line is written inside the transaction of the answer itself.
  const record = (tx: Pick<typeof db, "insert">) =>
    logActionIn(tx, a.actor, {
      action: decision === "confirm" ? "partner_wallet_confirm" : "partner_wallet_decline",
      objectType: "partner",
      objectId: id.toLowerCase(),
      after: { requestId, payoutAddress: r.address, network: r.network },
      note: clean.reason,
      signed: signed.signed,
    });
  const done = decision === "confirm" ? await confirmChange(db, id.toLowerCase(), requestId, admin, record) : await declineChange(db, id.toLowerCase(), requestId, admin, clean.reason ?? "", record);
  return NextResponse.json(done.body, { status: done.status });
}
