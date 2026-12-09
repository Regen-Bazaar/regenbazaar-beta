import { confirmedWallets } from "../../../lib/member-email";
import { NextResponse } from "next/server";
import { impactSubmissions, listings, partnerMembers, partnerRequests, partnerWallets, partners } from "@rb/db/schema";
import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "../../../lib/db";
import { requireActor } from "../../../lib/validator-auth";
import { logAction } from "../../../lib/action-log";
import { checkTeamAction } from "../../../lib/action-signature";
import { partnerShareError } from "../../../lib/partner-share";
import { soldEditions, soldOf } from "../../../lib/editions-sold";
import { latestInvites } from "../../../lib/partner-invites";
import { settleWallets, walletView } from "../../../lib/partner-wallet";

export const runtime = "nodejs";

// GET /api/partners — validators only: every partner with the listings attached to it.
export async function GET(req: Request) {
  const a = await requireActor(req);
  if ("response" in a) return a.response;
  const db = await getDb();
  const ids = (await db.select({ id: partnerWallets.partnerId }).from(partnerWallets).where(eq(partnerWallets.status, "confirmed"))).map((r) => r.id);
  for (const id of new Set(ids)) await settleWallets(db, id); // a confirmed change whose 48 hours have passed starts now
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
      orgId: impactSubmissions.orgId,
      withdrawnAt: listings.withdrawnAt,
      withdrawnReason: listings.withdrawnReason,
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
  // Admins learn only whether a person has a confirmed address, never the address.
  const withEmail = team ? await confirmedWallets(db, team.map((m) => m.wallet)) : new Set<string>();
  // The owner's open ask to end a partnership.
  // Payout wallet changes that wait for an admin (or for their 48 hours), and the owners' asks to stop sales.
  const open = a.actor.role === "admin" ? await db.select().from(partnerWallets).where(inArray(partnerWallets.status, ["pending", "confirmed"])) : [];
  const walletViews = new Map<string, Awaited<ReturnType<typeof walletView>>>();
  for (const id of new Set(open.map((r) => r.partnerId))) walletViews.set(id, await walletView(db, id));
  const stopAsks = new Map(
    a.actor.role === "admin"
      ? (await db.select().from(partnerRequests).where(and(eq(partnerRequests.kind, "stop"), eq(partnerRequests.status, "open")))).map((r) => [r.partnerId, { by: r.askedByName, at: r.createdAt.toISOString() }] as const)
      : [],
  );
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
      stopAsk: stopAsks.get(p.id) ?? null,
      profileWaiting: a.actor.role === "admin" && p.pendingProfile && !p.pendingProfile.refused ? { description: p.pendingProfile.description, website: p.pendingProfile.website, countries: p.pendingProfile.countries, checksText: p.pendingProfile.checksText, was: { description: p.description, website: p.website, countries: p.countries ?? [], checksText: p.checksText }, sentBy: p.pendingProfile.sentByName, sentByRole: team?.find((m) => m.partnerId === p.id && m.wallet.toLowerCase() === String(p.pendingProfile!.sentBy).toLowerCase())?.role ?? null, sentAt: p.pendingProfile.sentAt } : null,
      walletChanges: walletViews.get(p.id) ? { current: walletViews.get(p.id)!.current, keeping: walletViews.get(p.id)!.keeping, pending: walletViews.get(p.id)!.pending.map((w) => ({ ...w, askedByRole: team?.find((m) => m.partnerId === p.id && m.wallet.toLowerCase() === w.askedByWallet.toLowerCase())?.role ?? null, mine: !!a.actor.wallet && a.actor.wallet.toLowerCase() === w.askedByWallet.toLowerCase() })) } : null,
      signedBy: links && accepted ? { name: accepted.name, at: accepted.at } : null,
      members: team ? team.filter((m) => m.partnerId === p.id).map(({ partnerId: _id, ...m }) => ({ ...m, emailConfirmed: withEmail.has(m.wallet.toLowerCase()) })) : undefined,
      creators: new Set(attached.filter((l) => l.partnerId === p.id && l.active).map((l) => l.orgId)).size, // distinct creators with an impact on sale
      // A false claim that was withdrawn counts against the partner (architecture 3.5, point 6): derived from the listings, never stored.
      withdrawn: attached
        .filter((l) => l.partnerId === p.id && l.withdrawnAt)
        .sort((x, y) => y.withdrawnAt!.getTime() - x.withdrawnAt!.getTime())
        .map((l) => ({ title: l.title, at: l.withdrawnAt!.toISOString(), reason: l.withdrawnReason })),
      listings: attached
        .filter((l) => l.partnerId === p.id)
        .map(({ partnerId: _p, contractGeneration, maxEditions, firstSaleAt, orgId: _o, withdrawnAt: _w, withdrawnReason: _r, ...l }) => ({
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
