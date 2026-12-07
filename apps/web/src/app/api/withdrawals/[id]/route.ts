import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { requireActor } from "../../../../lib/validator-auth";
import { decideRequest } from "../../../../lib/withdrawals";
import { checkTeamAction } from "../../../../lib/action-signature";
import { isStepDone, sendRevoke, sendWithdraw, waitForTx } from "../../../../lib/onchain";
import { isUuid } from "../../../../lib/uuid";

export const runtime = "nodejs";

// POST /api/withdrawals/<id> — admin only: {decision: "approve" | "reject", note?}. Approve withdraws on-chain
// (TRWIV4 + EAS revoke) and closes the listing; a failed on-chain step leaves the request open for a retry.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "request not found" }, { status: 404 });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  // Both decisions are signed by the admin's wallet: one marks the impact on-chain, the other puts it back on sale.
  let signed = null;
  if (body.decision === "approve" || body.decision === "reject") {
    const check = await checkTeamAction(a.actor, body.signed, { action: `withdraw_${body.decision}`, requestId: id.toLowerCase() });
    if (!check.ok) return check.response;
    signed = check.signed;
  }
  const r = await decideRequest(await getDb(), a.actor, id, { decision: body.decision, note: body.note, signed }, { sendWithdraw, sendRevoke, waitForTx, isDone: isStepDone });
  return NextResponse.json(r.body, { status: r.status });
}
