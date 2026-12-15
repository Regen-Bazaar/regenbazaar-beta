import { NextResponse } from "next/server";
import { and, eq, gt, isNull } from "drizzle-orm";
import { isAddress, zeroAddress } from "viem";
import { partnerInvites, partnerMembers, partners, type PartnerAcceptance } from "@rb/db/schema";
import { getDb } from "../../../../../lib/db";
import { checkSigned, creatorSessionWallet } from "../../../../../lib/creator-auth";
import { consumeNonce } from "../../../../../lib/validator-auth";
import { clientIp, rateLimit } from "../../../../../lib/rate-limit";
import { sanctionsGate } from "../../../../../lib/sanctions";
import { logAction } from "../../../../../lib/action-log";
import { findInvite } from "../../../../../lib/partner-invites";
import { checkSafe, isContract, safeRefusal, saleNetworks } from "../../../../../lib/partner-safe";
import { TERMS_VERSION, acceptStatement, termsHash, walletStatement } from "../../../../../lib/partner-terms";

export const runtime = "nodejs";

type Signed = { message: string; signature: string };
const signedPart = (v: unknown): Signed | null => {
  const s = v as Partial<Signed> | null;
  return s && typeof s.message === "string" && typeof s.signature === "string" && s.message.length <= 1500 && /^0x[0-9a-fA-F]{130}$/.test(s.signature) ? { message: s.message, signature: s.signature } : null;
};
const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });

// POST /api/partner/join/accept {t, name, walletKind, payoutAddress, signed, walletProof?} — the partner signs the
// terms with its sign-in wallet. The message carries the partner, the share, the payout wallet and the fingerprint
// of the terms, all rebuilt here from the record: a signature over anything else is refused. The signer becomes an
// owner. A new partner moves to `accepted`; a working one keeps its state, wallet and share.
export async function POST(req: Request) {
  const db = await getDb();
  const wallet = await creatorSessionWallet(db, req);
  if (!wallet) return refuse("sign in first", 401);
  if (!rateLimit(`joinaccept:${clientIp(req)}`, 30, 3_600_000)) return refuse("too many attempts, try again later", 429);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return refuse("invalid json", 400);
  const found = await findInvite(db, body.t);
  if (!found || found.state !== "open") return refuse("this link no longer works", 410);
  const { invite, partner } = found;
  const existing = partner.status !== "invited";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 2 || name.length > 80) return refuse("write your name, 2 to 80 characters", 422);

  // The payout wallet. A working partner keeps the one on its record, whatever the request says.
  let payout: string;
  let kind: PartnerAcceptance["walletKind"];
  if (existing) {
    payout = partner.payoutAddress.toLowerCase();
    if (payout === wallet) kind = "same";
    else {
      const code = await isContract(payout, await saleNetworks(db, partner.id)).catch(() => null);
      if (code === null) return refuse("the network did not answer, nothing was saved. Try again.", 503);
      kind = code ? "safe" : "other";
    }
  } else {
    if (body.walletKind !== "same" && body.walletKind !== "other" && body.walletKind !== "safe") return refuse("choose where your share goes", 422);
    kind = body.walletKind;
    payout = kind === "same" ? wallet : typeof body.payoutAddress === "string" ? body.payoutAddress.trim().toLowerCase() : "";
    if (!isAddress(payout, { strict: false }) || payout === zeroAddress) return refuse("enter a full wallet address", 422);
    if (kind !== "same" && payout === wallet) return refuse("that is the wallet you signed in with. Choose it above.", 422);
  }

  // Sanctions: the partner's sign-in wallet and payout wallet (only the list is checked here, not its age).
  const sanctioned = await sanctionsGate(db, { chain: { id: 0, testnet: true } } as never, [{ role: "partner", wallet }, { role: "payout", wallet: payout }]);
  if (sanctioned) return refuse(sanctioned.status === 403 ? "this wallet cannot be used" : sanctioned.error, sanctioned.status);

  const signed = signedPart(body.signed);
  if (!signed) return refuse("sign the terms in your wallet", 401);
  const now = new Date();
  const statement = acceptStatement({ partnerId: partner.id, feeBps: partner.feeBps, payoutWallet: payout });
  const main = await checkSigned(signed.message, signed.signature, { statement }, now);
  if (!main.ok || main.wallet !== wallet) return refuse("the signature does not match these terms and this wallet. Sign again.", 401);

  let proof: { signed: Signed; nonce: string } | null = null;
  if (kind === "other") {
    const p = signedPart(body.walletProof);
    if (!p) return refuse("the payout wallet has not signed that it is yours", 401);
    const checked = await checkSigned(p.message, p.signature, { statement: walletStatement(partner.id) }, now);
    if (!checked.ok || checked.wallet !== payout) return refuse("the payout wallet's signature is not valid. Sign with that wallet again.", 401);
    proof = { signed: p, nonce: checked.nonce };
  }
  if (kind === "safe") {
    const check = await checkSafe(payout, wallet, await saleNetworks(db, partner.id));
    if (!check.ok) return refuse(safeRefusal(check, wallet), check.reason === "unanswered" ? 503 : 422);
  }
  if (!(await consumeNonce(main.nonce)) || (proof && !(await consumeNonce(proof.nonce)))) return refuse("a signature was already used or has expired. Sign again.", 401);

  const accepted: PartnerAcceptance = {
    wallet,
    name,
    at: now.toISOString(),
    payoutWallet: payout,
    walletKind: kind,
    termsVersion: TERMS_VERSION,
    termsHash: termsHash(partner.feeBps),
    message: signed.message,
    signature: signed.signature,
    walletProof: proof?.signed ?? null,
  };

  const done = await db.transaction(async (tx) => {
    // The link is spent first and only once: of two requests with it, one finds nothing to update.
    const [used] = await tx
      .update(partnerInvites)
      .set({ usedAt: now, usedBy: wallet })
      .where(and(eq(partnerInvites.id, invite.id), isNull(partnerInvites.usedAt), isNull(partnerInvites.revokedAt), gt(partnerInvites.expiresAt, now)))
      .returning({ id: partnerInvites.id });
    if (!used) return false;
    const [changed] = await tx
      .update(partners)
      .set(existing ? { accepted, termsVersion: TERMS_VERSION } : { accepted, termsVersion: TERMS_VERSION, status: "accepted", payoutAddress: payout })
      .where(and(eq(partners.id, partner.id), eq(partners.status, partner.status)))
      .returning({ id: partners.id });
    if (!changed) throw new Error("partner changed while accepting");
    const [member] = await tx
      .select({ id: partnerMembers.id })
      .from(partnerMembers)
      .where(and(eq(partnerMembers.partnerId, partner.id), eq(partnerMembers.wallet, wallet), isNull(partnerMembers.removedAt)))
      .limit(1);
    if (member) await tx.update(partnerMembers).set({ role: "owner" }).where(eq(partnerMembers.id, member.id));
    else await tx.insert(partnerMembers).values({ partnerId: partner.id, wallet, name, role: "owner", addedBy: wallet });
    return true;
  });
  if (!done) return refuse("this link no longer works", 410);

  await logAction(db, null, {
    action: "partner_accept",
    objectType: "partner",
    objectId: partner.id,
    wallet,
    after: { name, payoutAddress: payout, walletKind: kind, feeBps: partner.feeBps, termsVersion: TERMS_VERSION, termsHash: accepted.termsHash, walletProof: accepted.walletProof },
    signed: { wallet, text: statement, ...signed },
  });
  return NextResponse.json({ ok: true, partnerId: partner.id });
}
