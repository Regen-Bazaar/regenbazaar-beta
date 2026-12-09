import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { isAddress, zeroAddress } from "viem";
import { partnerMembers, partners } from "@rb/db/schema";
import { getDb } from "../../../../../lib/db";
import { requireActor, type Actor } from "../../../../../lib/validator-auth";
import { logActionIn } from "../../../../../lib/action-log";
import { checkTeamAction, type SignedAction } from "../../../../../lib/action-signature";
import { isMemberRole, membersOf } from "../../../../../lib/partner-members";
import { isUuid } from "../../../../../lib/uuid";
import type { TeamAction } from "../../../../../lib/validator-constants";

export const runtime = "nodejs";

// POST and DELETE /api/partners/<id>/members — an admin adds or removes a wallet that may open this partner's
// cabinet. Every change carries the admin wallet's signature: there is no unsigned path, the shared access code
// included, and each change is one line in the log.

type Ctx = { params: Promise<{ id: string }> };

type Prepared =
  | { ok: false; response: Response }
  | { ok: true; actor: Actor; body: Record<string, unknown>; db: Awaited<ReturnType<typeof getDb>>; partner: { id: string; status: string } };

async function prepare(req: Request, ctx: Ctx): Promise<Prepared> {
  const a = await requireActor(req, "admin");
  if ("response" in a) return { ok: false, response: a.response };
  const { id } = await ctx.params;
  if (!isUuid(id)) return { ok: false, response: NextResponse.json({ error: "partner not found" }, { status: 404 }) };
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, response: NextResponse.json({ error: "invalid json" }, { status: 400 }) };
  }
  const db = await getDb();
  const [partner] = await db.select({ id: partners.id, status: partners.status }).from(partners).where(eq(partners.id, id)).limit(1);
  if (!partner) return { ok: false, response: NextResponse.json({ error: "partner not found" }, { status: 404 }) };
  return { ok: true, actor: a.actor, body, db, partner };
}

async function signedBy(actor: Actor, raw: unknown, action: TeamAction): Promise<{ ok: true; signed: SignedAction } | { ok: false; response: Response }> {
  const checked = await checkTeamAction(actor, raw, action);
  if (!checked.ok) return { ok: false, response: checked.response };
  if (!checked.signed) return { ok: false, response: NextResponse.json({ error: "confirm this action with your wallet signature" }, { status: 401 }) };
  return { ok: true, signed: checked.signed };
}

export async function POST(req: Request, ctx: Ctx) {
  const p = await prepare(req, ctx);
  if (!p.ok) return p.response;
  const { actor, body, db, partner } = p;
  const wallet = typeof body.wallet === "string" ? body.wallet.trim().toLowerCase() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const role = body.role;
  if (!isAddress(wallet, { strict: false }) || wallet === zeroAddress) return NextResponse.json({ error: "enter a full wallet address" }, { status: 422 });
  if (name.length < 2 || name.length > 80) return NextResponse.json({ error: "name must be 2 to 80 characters" }, { status: 422 });
  if (!isMemberRole(role)) return NextResponse.json({ error: "role must be owner or member" }, { status: 422 });
  // Before a partner has accepted its terms nobody is in its team: its first owner is whoever accepts.
  if (partner.status === "invited" || partner.status === "accepted") return NextResponse.json({ error: "this partner has not been activated yet" }, { status: 409 });
  const team = await membersOf(db, partner.id);
  if (role !== "owner" && !team.some((m) => m.role === "owner")) return NextResponse.json({ error: "add an owner first" }, { status: 422 });
  const signed = await signedBy(actor, body.signed, { action: "partner_member_add", partnerId: partner.id, wallet, name, role });
  if (!signed.ok) return signed.response;
  // The unique index on active rows refuses a second row for the same wallet, also when two requests race.
  // The row and its log line are one transaction (notices are read from the log).
  const added = await db.transaction(async (tx) => {
    const [a] = await tx.insert(partnerMembers).values({ partnerId: partner.id, wallet, name, role, addedBy: signed.signed.wallet }).onConflictDoNothing().returning();
    if (a) await logActionIn(tx, actor, { action: "partner_member_add", objectType: "partner", objectId: partner.id, after: { wallet, name, role }, signed: signed.signed });
    return a;
  });
  if (!added) return NextResponse.json({ error: "this wallet is already in the team" }, { status: 409 });
  return NextResponse.json({ members: await membersOf(db, partner.id) }, { status: 201 });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const p = await prepare(req, ctx);
  if (!p.ok) return p.response;
  const { actor, body, db, partner } = p;
  const wallet = typeof body.wallet === "string" ? body.wallet.trim().toLowerCase() : "";
  const member = (await membersOf(db, partner.id)).find((m) => m.wallet === wallet);
  if (!member) return NextResponse.json({ error: "this wallet is not in the team" }, { status: 404 });
  const signed = await signedBy(actor, body.signed, { action: "partner_member_remove", partnerId: partner.id, wallet });
  if (!signed.ok) return signed.response;
  // The partner row is locked, so two removals at once cannot both count two owners.
  const outcome = await db.transaction(async (tx) => {
    await tx.select({ id: partners.id }).from(partners).where(eq(partners.id, partner.id)).for("update");
    if (member.role === "owner") {
      const owners = await tx.select({ id: partnerMembers.id }).from(partnerMembers).where(and(eq(partnerMembers.partnerId, partner.id), eq(partnerMembers.role, "owner"), isNull(partnerMembers.removedAt)));
      if (owners.length <= 1) return "last" as const;
    }
    const [done] = await tx
      .update(partnerMembers)
      .set({ removedAt: new Date() })
      .where(and(eq(partnerMembers.id, member.id), isNull(partnerMembers.removedAt)))
      .returning({ id: partnerMembers.id });
    if (!done) return "gone" as const;
    await logActionIn(tx, actor, { action: "partner_member_remove", objectType: "partner", objectId: partner.id, before: { wallet, name: member.name, role: member.role }, signed: signed.signed });
    return "removed" as const;
  });
  if (outcome === "last") return NextResponse.json({ error: "this is the last owner: add another owner first" }, { status: 409 });
  const removed = outcome === "removed";
  return NextResponse.json({ members: await membersOf(db, partner.id) });
}
