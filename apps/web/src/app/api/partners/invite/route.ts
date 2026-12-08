import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { zeroAddress } from "viem";
import { partners } from "@rb/db/schema";
import { getDb } from "../../../../lib/db";
import { requireActor } from "../../../../lib/validator-auth";
import { logAction } from "../../../../lib/action-log";
import { checkTeamAction } from "../../../../lib/action-signature";
import { partnerShareError } from "../../../../lib/partner-share";
import { makeInvite } from "../../../../lib/partner-invites";
import { slugError } from "../../../../lib/partner-slug";

export const runtime = "nodejs";

// POST /api/partners/invite — "Invite a partner": a new record in `invited` with its name, kind, share, page address
// and public or test choice, and a one-time link. The share is typed once and has no route that changes it.
// The record has no payout wallet until the partner names and proves one on the join page.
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
  const kind = body.kind;
  if (kind !== "verifying" && kind !== "introducing") return NextResponse.json({ error: "choose what kind of partner it is" }, { status: 422 });
  const feeBps = typeof body.feeBps === "number" ? body.feeBps : NaN;
  const bad = partnerShareError({ name, payoutAddress: "0x0000000000000000000000000000000000000001", feeBps });
  if (bad) return NextResponse.json({ error: bad }, { status: 422 });
  const slug = typeof body.slug === "string" ? body.slug.trim() : "";
  const badSlug = slugError(slug);
  if (badSlug) return NextResponse.json({ error: badSlug }, { status: 422 });
  if (typeof body.public !== "boolean") return NextResponse.json({ error: "choose who sees the partner" }, { status: 422 });

  const db = await getDb();
  const [taken] = await db.select({ name: partners.name }).from(partners).where(eq(partners.slug, slug)).limit(1);
  if (taken) return NextResponse.json({ error: `${taken.name} already has this address. Choose another.` }, { status: 409 });
  const signed = await checkTeamAction(a.actor, body.signed, { action: "partner_invite", name, kind, feeBps, slug, public: body.public });
  if (!signed.ok) return signed.response;
  if (!signed.signed) return NextResponse.json({ error: "confirm this action with your wallet signature" }, { status: 401 });

  const wallet = signed.signed.wallet;
  const isPublic = body.public;
  const made = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(partners)
      .values({ name, kind, feeBps, slug, public: isPublic, status: "invited", active: false, payoutAddress: zeroAddress })
      .onConflictDoNothing()
      .returning();
    return created ? { created, link: await makeInvite(tx, created.id, wallet) } : null;
  });
  if (!made) return NextResponse.json({ error: "this page address was just taken. Choose another." }, { status: 409 });
  await logAction(db, a.actor, {
    action: "partner_invite",
    objectType: "partner",
    objectId: made.created.id,
    after: { name, kind, feeBps, slug, public: isPublic, expiresAt: made.link.expiresAt },
    signed: signed.signed,
  });
  return NextResponse.json({ partnerId: made.created.id, link: made.link }, { status: 201, headers: { "cache-control": "no-store" } });
}
