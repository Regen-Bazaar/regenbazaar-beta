import { NextResponse } from "next/server";
import { listings, partners } from "@rb/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { zeroAddress } from "viem";
import { getDb } from "../../../../../lib/db";
import { currentNonceOnChain, isRevision4Family, mintedOnChain, onchainEnabled, saleTermsOnChain, signVoucher, type ImpactVoucher, type SaleTermsOnChain } from "../../../../../lib/onchain";
import { G5_VOUCHER_LIFE_SECS, buyerFromQuery, saleGate } from "../../../../../lib/generation5";
import { clientIp } from "../../../../../lib/rate-limit";
import { sharedRateLimit } from "../../../../../lib/rate-limit-db";
import { sanctionsGate } from "../../../../../lib/sanctions";
import { salesCheck } from "../../../../../lib/sales-switch";
import { contractGenerationOf } from "../../../../../lib/revision4";
import { editionLimit, editionLimitError, limitFactsFor, purchaseAmount } from "../../../../../lib/edition-limit";
import { findBuyerCurrency, isDeployed, networkByChainId, usdToTokenUnits, type SaleCurrency } from "../../../../../lib/networks";
import { isUuid } from "../../../../../lib/uuid";
import {
  PLATFORM_FEE_BPS,
  RESALE_FEE_BPS,
  RESALE_PARTNER_BPS,
  partnerShareError,
} from "../../../../../lib/partner-share";

export const runtime = "nodejs";

const ROYALTY_BPS = 250; // secondary-sale royalty to the creator, owner decision 2026-10-07 (<= TRWI MAX_ROYALTY_BPS = 1000)
const DEADLINE_SECS = 3600;

// GET /api/listings/<id>/voucher — return a freshly platform-signed EIP-712 voucher for a primary listing.
// The buyer submits {voucher, signature} to RegenPrimarySale.redeem() to pay + lazily mint editions.
// Revision 4: ?currency=<address> picks one of the network's stablecoins; the USD price is converted to it.
// ?amount=<editions> (default 1) is what the buyer is about to redeem; it is checked against the edition limit.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "listing not found" }, { status: 404 });
  if (!onchainEnabled()) return NextResponse.json({ error: "onchain not configured" }, { status: 503 });
  const db = await getDb();
  // The route signs on every call and reads the chain: a script must not be able to drain the node's quota.
  // The count lives in the database because two web copies take turns.
  if (!(await sharedRateLimit(db, `voucher:${clientIp(req)}`, 30, 60_000))) {
    return NextResponse.json({ error: "too many requests, try again in a minute" }, { status: 429 });
  }
  const [l] = await db.select().from(listings).where(eq(listings.id, id)).limit(1);
  if (!l || !l.active) return NextResponse.json({ error: "listing not found" }, { status: 404 });
  // The listing's own chain decides the signing domain, never the visitor's cookie.
  const net = networkByChainId(l.chainId);
  if (!net) return NextResponse.json({ error: "listing network not supported" }, { status: 404 });
  // A listing is sold only on the contract generation it was attested for (never on both).
  if (l.contractGeneration !== contractGenerationOf(net)) {
    return NextResponse.json({ error: "this listing belongs to the previous contracts and is closed" }, { status: 409 });
  }
  if (l.withdrawnAt) return NextResponse.json({ error: "this impact was withdrawn" }, { status: 409 });
  // The network's sales switch (closed, team only, open), read from the database on every call. When it is not open the
  // permission is made out to the asking wallet: the editions can only go there. Generation 5 also takes the
  // money only from that wallet, so the sanctions check below covers the payer.
  if (!isDeployed(net)) return NextResponse.json({ error: "this network has no contracts yet" }, { status: 503 });
  const asked = buyerFromQuery(new URL(req.url).searchParams.get("buyer"));
  const sales = await salesCheck(db, net, asked, isRevision4Family(net));
  if (sales.refusal) return NextResponse.json({ error: sales.refusal.error }, { status: sales.refusal.status });
  // Generation 5: sales open 24 hours after the record was made, and the record must not be marked withdrawn on the chain
  // (a withdrawal made by the Safe never touches our database first). Checked before anything is signed.
  const generation5 = net.primarySaleVersion === 4;
  let g5: SaleTermsOnChain | null = null;
  let buyer: `0x${string}` | null = null;
  if (generation5) {
    // The permission is made out to the wallet that asks: only it can pay and get the editions (a public mempool shows
    // pending redeems).
    buyer = asked;
    if (!buyer) return NextResponse.json({ error: "connect your wallet to buy" }, { status: 422 });
    try {
      g5 = await saleTermsOnChain(net, l.easUid as `0x${string}`);
    } catch {
      return NextResponse.json({ error: `${net.chain.name} is not answering, try again in a minute` }, { status: 503 });
    }
    const gate = saleGate(l, g5, Math.floor(Date.now() / 1000));
    if (gate) return NextResponse.json({ error: gate.error, ...(gate.onSaleFrom ? { onSaleFrom: gate.onSaleFrom } : {}) }, { status: gate.status });
  }

  // How many editions the buyer is about to redeem (?amount=N, default 1). The voucher does not carry the
  // amount (the contract takes it with the redeem call and bounds it by maxEditions and mintCap); the site
  // refuses to sign for an amount that cannot be sold now.
  const amount = purchaseAmount(new URL(req.url).searchParams.get("amount"), l.maxEditions);
  if (amount === null) return NextResponse.json({ error: `choose from 1 to ${l.maxEditions} editions` }, { status: 422 });

  // Revision 4: the buyer's coin must be on this network's list (the contract allowlist holds the same coins).
  let coin: SaleCurrency | undefined;
  if (isRevision4Family(net)) {
    const asked = new URL(req.url).searchParams.get("currency") ?? "";
    coin = /^0x[0-9a-fA-F]{40}$/.test(asked) ? findBuyerCurrency(net, asked) : undefined;
    if (!coin) return NextResponse.json({ error: "choose one of this network's stablecoins" }, { status: 422 });
  }

  // Edition limit (revision 4 only): the signed mintCap binds it on-chain; refuse to sign once nothing is left.
  let mintCap: bigint | undefined;
  if (isRevision4Family(net)) {
    let minted: number;
    try {
      minted = Number(g5 ? g5.minted : await mintedOnChain(net, BigInt(l.tokenId)));
    } catch {
      return NextResponse.json({ error: `${net.chain.name} is not answering, try again in a minute` }, { status: 503 });
    }
    const now = new Date();
    if (minted > 0 && !l.firstSaleAt) {
      // First sale seen by the site (not earlier than the real one, so the 30 days never open early).
      await db.update(listings).set({ firstSaleAt: now }).where(and(eq(listings.id, l.id), isNull(listings.firstSaleAt)));
      l.firstSaleAt = now;
    }
    const limit = editionLimit(await limitFactsFor(db, l.id, now));
    const bad = editionLimitError(limit, minted, amount);
    if (bad) return NextResponse.json({ error: bad, limit }, { status: 409 });
    mintCap = BigInt(limit.cap);
  }

  // Partner share (RegenPrimarySale v2). A listing with a partner is never sold without the partner's share.
  let partner = zeroAddress as `0x${string}`;
  let partnerFeeBps = 0n;
  if (l.partnerId) {
    const [p] = await db.select().from(partners).where(eq(partners.id, l.partnerId)).limit(1);
    if (!p || !p.active) return NextResponse.json({ error: "listing partner is not active" }, { status: 409 });
    // The wallet the impact was approved with: on revision 4 the contract refuses any other than the attested one.
    // Generation 5 also signs the share that was attested, never the partner row's current one.
    const payoutAddress = l.partnerPayout ?? p.payoutAddress;
    const bad = partnerShareError({ ...p, payoutAddress, feeBps: generation5 ? (l.partnerFeeBps ?? 0) : p.feeBps });
    if (bad) return NextResponse.json({ error: bad }, { status: 409 });
    if (net.primarySaleVersion < 2) {
      return NextResponse.json({ error: "partner share is not available on this network yet" }, { status: 409 });
    }
    partner = payoutAddress as `0x${string}`;
    partnerFeeBps = BigInt(generation5 ? (l.partnerFeeBps ?? 0) : p.feeBps);
  }

  // Sanctions: the buyer and everyone who is paid out of this sale. The list is read from our own database.
  const sanctions = await sanctionsGate(db, net, [
    { role: "buyer", wallet: asked },
    { role: "payout", wallet: l.beneficiary },
    { role: "partner", wallet: partner === zeroAddress ? null : partner },
  ]);
  if (sanctions) return NextResponse.json({ error: sanctions.error }, { status: sanctions.status });

  let nonce = BigInt(l.nonce);
  if (generation5) {
    // The sale contract's own count: raised by bumpNonce when sales stop, so earlier permissions no longer work.
    try {
      nonce = await currentNonceOnChain(net, BigInt(l.tokenId));
    } catch {
      return NextResponse.json({ error: `${net.chain.name} is not answering, try again in a minute` }, { status: 503 });
    }
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + (generation5 ? G5_VOUCHER_LIFE_SECS : DEADLINE_SECS));
  const voucher: ImpactVoucher = {
    tokenId: BigInt(l.tokenId),
    creator: l.beneficiary as `0x${string}`, // NGO (== attestation.ngo)
    totalIV: BigInt(l.totalIvWei),
    maxEditions: BigInt(l.maxEditions),
    // Revision 4 listings hold a USD price; converted exactly into the chosen coin's own units.
    pricePerEdition: coin ? usdToTokenUnits(BigInt(l.pricePerEdition), coin) : BigInt(l.pricePerEdition),
    currency: (coin ? coin.address : l.currency) as `0x${string}`,
    beneficiary: l.beneficiary as `0x${string}`,
    easUID: l.easUid as `0x${string}`,
    metadataURI: l.metadataUri,
    royaltyBps: BigInt(generation5 ? (l.royaltyBps ?? ROYALTY_BPS) : ROYALTY_BPS),
    feeBps: BigInt(PLATFORM_FEE_BPS),
    partner,
    partnerFeeBps,
    nonce,
    deadline,
  };
  if (isRevision4Family(net)) {
    // Revision 4: editions go to the payer (generation 5: to the named buyer); resale shares are fixed on-chain at the impact's first sale.
    voucher.recipient = generation5 || sales.state !== "open" ? (asked ?? zeroAddress) : zeroAddress;
    // Generation 5: the shares are the attested ones, and the price may never be below the attested minimum.
    voucher.resaleFeeBps = BigInt(generation5 ? (l.resaleFeeBps ?? RESALE_FEE_BPS) : RESALE_FEE_BPS);
    voucher.resalePartnerBps = partner === zeroAddress ? 0n : BigInt(generation5 ? (l.resalePartnerBps ?? RESALE_PARTNER_BPS) : RESALE_PARTNER_BPS);
    voucher.mintCap = mintCap;
  }
  const signature = await signVoucher(net, voucher);

  // bigints -> strings for JSON; the client reconstructs them for the redeem call.
  return NextResponse.json({
    contract: net.primarySale,
    chainId: net.chain.id,
    version: net.primarySaleVersion,
    signature,
    voucher: {
      tokenId: voucher.tokenId.toString(),
      creator: voucher.creator,
      totalIV: voucher.totalIV.toString(),
      maxEditions: voucher.maxEditions.toString(),
      pricePerEdition: voucher.pricePerEdition.toString(),
      currency: voucher.currency,
      beneficiary: voucher.beneficiary,
      easUID: voucher.easUID,
      metadataURI: voucher.metadataURI,
      royaltyBps: voucher.royaltyBps.toString(),
      feeBps: voucher.feeBps.toString(),
      partner: voucher.partner,
      partnerFeeBps: voucher.partnerFeeBps.toString(),
      nonce: voucher.nonce.toString(),
      deadline: voucher.deadline.toString(),
      ...(isRevision4Family(net)
        ? {
            recipient: voucher.recipient,
            resaleFeeBps: voucher.resaleFeeBps?.toString(),
            resalePartnerBps: voucher.resalePartnerBps?.toString(),
            mintCap: voucher.mintCap?.toString(),
          }
        : {}),
    },
  });
}
