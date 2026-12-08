import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { keccak256, getAddress, isAddress } from "viem";
import { partners, type PartnerAcceptance } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { getDb } from "../../../../../lib/db";
import { requireActor } from "../../../../../lib/validator-auth";
import { logAction } from "../../../../../lib/action-log";
import { checkTeamAction } from "../../../../../lib/action-signature";
import { checkSafe, saleNetworks } from "../../../../../lib/partner-safe";
import { slugError } from "../../../../../lib/partner-slug";
import { acceptStatement } from "../../../../../lib/partner-terms";
import { networkByChainId } from "../../../../../lib/networks";
import { isUuid } from "../../../../../lib/uuid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
type WalletState = { state: "ok" | "failed" | "unanswered"; lines: string[]; url: string | null };

const short = (w: string) => {
  const a = isAddress(w, { strict: false }) ? getAddress(w) : w;
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
};

/** The payout wallet checked again now, as the admin reads it before signing. */
async function walletState(db: DB, partnerId: string, a: PartnerAcceptance): Promise<WalletState> {
  const w = short(a.payoutWallet);
  if (a.walletKind === "same") return { state: "ok", lines: [`Payout wallet ${w} is the wallet that signed the terms`], url: null };
  if (a.walletKind === "other") return { state: "ok", lines: [`Payout wallet ${w} signed that it receives the share`], url: null };
  const networks = await saleNetworks(db, partnerId);
  const check = await checkSafe(a.payoutWallet, a.wallet, networks);
  const explorer = networkByChainId(networks[0].chain.id)?.chain.blockExplorers?.default.url;
  const url = explorer ? `${explorer}/address/${a.payoutWallet}` : null;
  if (check.ok) return { state: "ok", lines: [`Payout wallet ${w} is a Safe on ${check.networks.join(", ")}`, `${a.name}'s wallet is one of its ${check.owners} owners`], url };
  if (check.reason === "unanswered") return { state: "unanswered", lines: [`${check.network} did not answer, the wallet is not checked`], url };
  const line = check.reason === "no_safe" ? `There is no Safe at ${w} on ${check.network}` : `${a.name}'s wallet is not an owner of the Safe on ${check.network}`;
  return { state: "failed", lines: [line], url };
}

async function waiting(db: DB, id: string) {
  const [partner] = await db.select().from(partners).where(eq(partners.id, id)).limit(1);
  return partner && partner.status === "accepted" && partner.accepted ? { partner, accepted: partner.accepted } : null;
}

// GET /api/partners/<id>/activation — admins: the partner's signature and the wallet check, before "Activate".
export async function GET(req: Request, ctx: Ctx) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  const db = await getDb();
  const w = isUuid(id) ? await waiting(db, id) : null;
  if (!w) return NextResponse.json({ error: "this partner is not waiting for activation" }, { status: 404 });
  const { partner, accepted } = w;
  return NextResponse.json(
    {
      partnerId: partner.id,
      name: partner.name,
      kind: partner.kind,
      feeBps: partner.feeBps,
      slug: partner.slug,
      public: partner.public,
      payoutAddress: partner.payoutAddress,
      acceptance: keccak256(accepted.signature as `0x${string}`),
      signedBy: { name: accepted.name, at: accepted.at, termsVersion: accepted.termsVersion },
      wallet: await walletState(db, partner.id, accepted),
    },
    { headers: { "cache-control": "no-store" } },
  );
}

// POST /api/partners/<id>/activation — the admin signs `partner_activate`. The page address and the public or test
// choice are fixed here, and both signatures stay on the one log line.
export async function POST(req: Request, ctx: Ctx) {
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
  const w = await waiting(db, id);
  if (!w) return NextResponse.json({ error: "this partner is not waiting for activation" }, { status: 409 });
  const { partner, accepted } = w;
  const slug = typeof body.slug === "string" ? body.slug.trim() : "";
  const badSlug = slugError(slug);
  if (badSlug) return NextResponse.json({ error: badSlug }, { status: 422 });
  if (typeof body.public !== "boolean") return NextResponse.json({ error: "choose who sees the partner" }, { status: 422 });
  const [taken] = await db.select({ id: partners.id, name: partners.name }).from(partners).where(eq(partners.slug, slug)).limit(1);
  if (taken && taken.id !== partner.id) return NextResponse.json({ error: `${taken.name} already has this address. Choose another.` }, { status: 409 });
  const signed = await checkTeamAction(a.actor, body.signed, {
    action: "partner_activate",
    partnerId: partner.id,
    payoutAddress: partner.payoutAddress,
    feeBps: partner.feeBps,
    slug,
    public: body.public,
    acceptance: keccak256(accepted.signature as `0x${string}`),
  });
  if (!signed.ok) return signed.response;
  if (!signed.signed) return NextResponse.json({ error: "confirm this action with your wallet signature" }, { status: 401 });
  const check = await walletState(db, partner.id, accepted);
  if (check.state !== "ok") return NextResponse.json({ error: check.lines[0] }, { status: check.state === "unanswered" ? 503 : 409 });

  // Conditional on the very acceptance that was signed for: a new link meanwhile makes this match nothing.
  const [updated] = await db
    .update(partners)
    .set({ status: "active", active: true, slug, public: body.public, activatedBy: signed.signed.wallet })
    .where(and(eq(partners.id, partner.id), eq(partners.status, "accepted"), eq(partners.payoutAddress, partner.payoutAddress)))
    .returning({ id: partners.id });
  if (!updated) return NextResponse.json({ error: "this partner changed meanwhile. Reload the page." }, { status: 409 });
  await logAction(db, a.actor, {
    action: "partner_activate",
    objectType: "partner",
    objectId: partner.id,
    before: { status: "accepted" },
    after: {
      status: "active",
      slug,
      public: body.public,
      feeBps: partner.feeBps,
      payoutAddress: partner.payoutAddress,
      partnerSignature: { wallet: accepted.wallet, text: acceptStatement({ partnerId: partner.id, feeBps: partner.feeBps, payoutWallet: accepted.payoutWallet }), message: accepted.message, signature: accepted.signature },
    },
    signed: signed.signed,
  });
  return NextResponse.json({ ok: true });
}
