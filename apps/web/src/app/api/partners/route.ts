import { NextResponse } from "next/server";
import { impactSubmissions, listings, partnerMembers, partnerRequests, partners } from "@rb/db/schema";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "../../../lib/db";
import { requireActor } from "../../../lib/validator-auth";
import { logAction } from "../../../lib/action-log";
import { checkTeamAction } from "../../../lib/action-signature";
import { partnerShareError } from "../../../lib/partner-share";
import { soldEditions, soldOf } from "../../../lib/editions-sold";
import { latestInvites } from "../../../lib/partner-invites";

export const runtime = "nodejs";

// GET /api/partners — validators only: every partner with the listings attached to it.
export async function GET(req: Request) {
  const a = await requireActor(req);
  if ("response" in a) return a.response;
  const db = await getDb();
  const rows = await db.select().from(partners).orderBy(desc(partners.createdAt));
  const attached = await db
    .select({
      id: listings.id,
      partnerId: listings.partnerId,
      chainId: listings.chainId,
      tokenId: listings.tokenId,
      active: listings.active,
      submissionId: listings.submissionId,
      title: impactSubmissions.title,
      contractGeneration: listings.contractGeneration,
      maxEditions: listings.maxEditions,
      firstSaleAt: listings.firstSaleAt,
    })
    .from(listings)
    .innerJoin(impactSubmissions, eq(listings.submissionId, impactSubmissions.id))
    .where(isNotNull(listings.partnerId));
  // Editions already bought, from our purchase record (the detach dialog says whether a partner can be attached again).
  const soldByChain = new Map<number, Map<string, number> | null>();
  for (const chainId of new Set(attached.map((l) => l.chainId))) soldByChain.set(chainId, await soldEditions(db, chainId));
  // The teams, signatures and invitation links of partners are for admins only.
  const team =
    a.actor.role === "admin"
      ? await db.select({ partnerId: partnerMembers.partnerId, wallet: partnerMembers.wallet, name: partnerMembers.name, role: partnerMembers.role }).from(partnerMembers).where(isNull(partnerMembers.removedAt)).orderBy(asc(partnerMembers.addedAt))
      : null;
  const links = a.actor.role === "admin" ? await latestInvites(db) : null;
  // The owner's open ask to end a partnership.
  const asks = new Map(
    a.actor.role === "admin"
      ? (await db.select().from(partnerRequests).where(and(eq(partnerRequests.kind, "end"), eq(partnerRequests.status, "open")))).map((r) => [r.partnerId, { by: r.askedByName, at: r.createdAt.toISOString(), reason: r.reason }] as const)
      : [],
  );
  return NextResponse.json(
    rows.map(({ accepted, ...p }) => ({
      ...p,
      invite: links?.get(p.id) ?? null,
      endAsk: asks.get(p.id) ?? null,
      signedBy: links && accepted ? { name: accepted.name, at: accepted.at } : null,
      members: team ? team.filter((m) => m.partnerId === p.id).map(({ partnerId: _id, ...m }) => m) : undefined,
      listings: attached
        .filter((l) => l.partnerId === p.id)
        .map(({ partnerId: _p, contractGeneration, maxEditions, firstSaleAt, ...l }) => ({
          ...l,
          tokenId: String(l.tokenId),
          maxEditions,
          sold: soldOf(soldByChain.get(l.chainId) ?? null, { contractGeneration, tokenId: l.tokenId, maxEditions }),
          firstSaleAt,
          partnerFixed: contractGeneration >= 4,
        })),
    })),
  );
}

// POST /api/partners — create a partner. The share is fixed for the partner's lifetime (owner decision
// 2026-10-07): a different share means a new partner record, so listed lots never change their split.
export async function POST(req: Request) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 2 || name.length > 120) return NextResponse.json({ error: "name must be 2 to 120 characters" }, { status: 422 });
  const payoutAddress = typeof body.payoutAddress === "string" ? body.payoutAddress.trim() : "";
  const feeBps = typeof body.feeBps === "number" ? body.feeBps : NaN;
  const bad = partnerShareError({ name, payoutAddress, feeBps });
  if (bad) return NextResponse.json({ error: bad }, { status: 422 });
  // The payout address and share are fixed for the partner's lifetime: the admin's wallet signs them.
  const signed = await checkTeamAction(a.actor, body.signed, { action: "partner_create", name, payoutAddress, feeBps });
  if (!signed.ok) return signed.response;

  const db = await getDb();
  const [created] = await db.insert(partners).values({ name, payoutAddress, feeBps }).returning();
  await logAction(db, a.actor, {
    action: "partner_create",
    objectType: "partner",
    objectId: created.id,
    after: { name, payoutAddress, feeBps },
    signed: signed.signed,
  });
  return NextResponse.json({ ...created, listings: [], members: [], invite: null, signedBy: null }, { status: 201 });
}
