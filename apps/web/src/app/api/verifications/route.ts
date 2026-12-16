import { NextResponse } from "next/server";
import { verifications, impactSubmissions, organizations, listings, partners, proofPages, reviewNotes, externalCleanups, partnerConfirmations } from "@rb/db/schema";
import { CleanupTakenError, noteDuplicateCleanup, reserveCleanup } from "@rb/db/external-cleanups";
import { buildTokenMetadata } from "@rb/pipeline";
import {
  clampEsm,
  computeImpactValueV02,
  computePrice,
  computePriceV02,
  type CostDeclaration,
  isListable,
  parseProofLevel,
  type DomainScoreV02,
  type ExtractedAction,
  type ExtractedActionV02,
  type FrameworkTags,
  type ImpactContextV02,
  type ProofLevel,
} from "@rb/impact-engine";
import { and, desc, eq, sql } from "drizzle-orm";
import { parseUnits, zeroAddress } from "viem";
import { getDb } from "../../../lib/db";
import { pinFile, pinJson } from "../../../lib/ipfs";
import { sanctionsGate } from "../../../lib/sanctions";
import { onchainEnabled, attestImpact, signAttestation, broadcastRaw, attestationReceipt, attestationReplaced, hasCode, ivToWei, saleTermsOnChain, type ImpactClaimV2Extra } from "../../../lib/onchain";
import { MAX_EDITIONS_G5, onSaleFromSeconds, tokenIdFromUid } from "../../../lib/generation5";
import { recordOrReuse, recordableAgain, type G5Chain, NO_IV } from "../../../lib/generation5-register";
import { RESALE_FEE_BPS, RESALE_PARTNER_BPS, RESALE_ROYALTY_BPS, partnerShareError } from "../../../lib/partner-share";
import { attachCheck } from "../../../lib/partner-claim";
import { payoutFor } from "../../../lib/partner-wallet";
import { DEFAULT_NETWORK_KEY, NATIVE, USD_PRICE_DECIMALS, getNetwork, isNetworkKey, networkByChainId, usdPerUnit, type Network } from "../../../lib/networks";
import type { DB } from "@rb/db";
import { consumeNonce, requireActor, type Actor } from "../../../lib/validator-auth";
import { checkApproval, type ApprovalCheck } from "../../../lib/approval-signature";
import { attestationValidator, contractGenerationOf, isGeneration5 } from "../../../lib/revision4";
import { logAction } from "../../../lib/action-log";
import { siteUrl } from "../../../lib/site";
import { payoutConfirmError, selfApprovalError, sharedCodeError } from "../../../lib/validation-rules";
import { renderEmblemSvg } from "../../../lib/emblem";
import { sdgNumbers } from "../../../lib/sdg";
import { findApprovalTx } from "../../../lib/decleanup/read";
import { checkCleanupSale, isDeCleanupPartner, parseCleanupRef, reservationOf, sourceBlock, type CleanupSale } from "../../../lib/decleanup/single-sale";

export const runtime = "nodejs";

const MAX_EDITIONS = 100;
const MIN_REASON_CHARS = 5;
const MAX_REASON_CHARS = 2000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Hex = `0x${string}`;

// On approve (v2 lazy mint): pin metadata -> EAS attest (platform) -> register an off-chain primary
// LISTING (no mint; the buyer lazily mints on redeem via a signed voucher). Returns the listing refs.
type SignedApproval = Extract<ApprovalCheck, { ok: true }> & { wallet: string };

async function registerListing(db: DB, net: Network, submissionId: string, partnerId: string | null, actor: Actor, approval: SignedApproval | null, cleanup: CleanupSale | null) {
  // One report, one listing: if this impact is already listed on ANY network, never list it again
  // (re-approving is idempotent and a report is never mirrored onto a second chain).
  const [existing] = await db.select().from(listings).where(eq(listings.submissionId, submissionId)).orderBy(desc(listings.createdAt)).limit(1);
  const generation5 = contractGenerationOf(net) === 5;
  // Generation 5: an impact whose record was marked withdrawn on the chain may be recorded again; any other listing of it stands.
  let recordAgain = false;
  if (existing && generation5 && existing.contractGeneration === 5 && existing.chainId === net.chain.id && existing.withdrawnAt) {
    if (!(await saleTermsOnChain(net, existing.easUid as Hex)).withdrawn) {
      throw new Error("the earlier record of this impact is not marked withdrawn on the chain yet; mark it withdrawn first");
    }
    recordAgain = true;
  }
  if (existing && !recordAgain) {
    if (cleanup) {
      const { source, submissionId: cleanupId } = cleanup.cleanup;
      const [held] = await db
        .select({ id: externalCleanups.id })
        .from(externalCleanups)
        .where(and(eq(externalCleanups.impactId, submissionId), eq(externalCleanups.source, source), eq(externalCleanups.submissionId, cleanupId)))
        .limit(1);
      if (!held) throw new Error("this impact was already listed without that cleanup; approve it again without the cleanup number");
    }
    const where = networkByChainId(existing.chainId)?.key ?? String(existing.chainId);
    return { network: where, tokenId: String(existing.tokenId), easUid: existing.easUid, existing: true, partnerId: existing.partnerId };
  }
  const [s] = await db.select().from(impactSubmissions).where(eq(impactSubmissions.id, submissionId)).limit(1);
  if (!s || !s.ivValue) throw new Error("submission not found or unscored");
  const [org] = await db.select().from(organizations).where(eq(organizations.id, s.orgId)).limit(1);
  if (!org) throw new Error("org not found");
  const ngo = org.walletAddress as Hex;

  const c = (s.context ?? {}) as { regionCode?: string; country?: string; periodStart?: string; periodEnd?: string };
  const v02 = s.methodologyVersion === "v0.2";
  const domainScores = v02 ? ((s.domainScores ?? []) as DomainScoreV02[]) : [];
  const proofLevel = v02 ? (parseProofLevel(s.proofLevel) ?? null) : null;
  // Token picture: the light emblem (area tint, ring of goal colours, area icon, no text), drawn by fixed code from the
  // impact id, area and goals, so the same impact always gives the same file. Pinned so it outlives our site.
  const card = renderEmblemSvg({ seed: s.id, domain: s.domain, sdgs: sdgNumbers((s.frameworkTags as FrameworkTags | null)?.sdg) });
  const imageUri = await pinFile(card, "trwi.svg", "image/svg+xml");
  const meta = buildTokenMetadata({
    imageUri,
    title: s.title,
    domain: s.domain,
    actions: (s.extractedActions ?? []) as ExtractedAction[],
    frameworks: s.frameworkTags as FrameworkTags | null,
    impactValue: Number(s.ivValue),
    editions: MAX_EDITIONS,
    regionCode: c.regionCode ?? c.country ?? null, // coarse only: v0.2 publishes the country, never coordinates
    periodStart: c.periodStart ?? null,
    periodEnd: c.periodEnd ?? null,
    tablesVersion: s.tablesVersion ?? "",
    externalUrl: siteUrl(`/submission/${s.id}`),
    methodologyVersion: s.methodologyVersion ?? null,
    domainScores,
    proofLevel,
    iris: ((s.frameworkTags as { iris?: string[] } | null)?.iris ?? []),
    creatorSignature: s.submittedBy && s.submitMessage && s.submitSignature ? { wallet: s.submittedBy, message: s.submitMessage, signature: s.submitSignature } : null,
    validatorSignature: approval ? { wallet: approval.wallet, decision: approval.decision, message: approval.message, signature: approval.signature } : null,
    source: cleanup ? sourceBlock(cleanup.cleanup) : null,
  });

  const metadataURI = await pinJson(meta); // ipfs://<cid>
  // Read once: the wallet in the attestation and the one kept on the listing must be the same.
  let partnerWallet: Hex | null = null;
  let partnerRow: typeof partners.$inferSelect | null = null;
  if (partnerId) {
    const [p] = await db.select().from(partners).where(eq(partners.id, partnerId)).limit(1);
    if (!p) throw new Error("partner not found");
    partnerRow = p;
    // The wallet in force on this network now (a confirmed change whose 48 hours have passed counts).
    partnerWallet = ((await payoutFor(db, p.id, net.chain.id)) ?? p.payoutAddress) as Hex;
  }
  // Sanctions: the payout wallet and the partner's wallet are checked before anything is attested.
  const sanctioned = await sanctionsGate(db, net, [{ role: "payout", wallet: ngo }, { role: "partner", wallet: partnerWallet }]);
  if (sanctioned) throw new Error(sanctioned.status === 403 ? "a wallet on this listing cannot be used" : sanctioned.error);
  // Revision 4 (primarySaleVersion 3) writes the v2 attestation: proof level, methodology, validator, partner.
  let claimV2: ImpactClaimV2Extra | undefined;
  if (net.primarySaleVersion === 3) {
    claimV2 = {
      proofLevel: proofLevel ? Number(proofLevel.slice(1)) : 0,
      methodologyVersion: s.methodologyVersion ?? "v0.1",
      validator: attestationValidator(actor), // approving validator's sign-in wallet; zero in shared mode
      partner: partnerWallet ?? (zeroAddress as Hex),
      transferable: true,
    };
  }

  // Revision 4 and later: the buyer picks the stablecoin at purchase, so the listing keeps a USD price (USD_PRICE_DECIMALS)
  // and the zero address as "coin chosen at purchase"; the voucher route converts it per coin.
  const usdListing = contractGenerationOf(net) >= 4;
  const { address: currency, decimals } = usdListing ? { address: NATIVE, decimals: USD_PRICE_DECIMALS } : net.saleCurrency;
  // v0.2 (D4): price in USD = IV × rate × P × C, settled in the sale currency at its USD value.
  // v0.1 reports keep the v0.1 rule (IV × rate in the sale currency).
  // Price from IV × rate × P × E; declared costs only raise it (E ≤ 1.5).
  const ctx = (s.context ?? {}) as { cost?: CostDeclaration };
  const priceV02 = v02 ? computePriceV02(Number(s.ivValue), proofLevel, ctx.cost, MAX_EDITIONS) : null;
  if (v02 && !priceV02) throw new Error("a v0.2 report needs a proof level P1–P4 before it is priced");
  const perEdition = priceV02 ? priceV02.perEditionUsd / usdPerUnit(net.saleCurrency) : computePrice(Number(s.ivValue), MAX_EDITIONS).pricePerEdition;
  // Prices are rounded to 4 decimals; toFixed(18) would expose binary float noise (0.369 -> 0.368999999999999995),
  // so cap at 6 decimals: exact for the rounded price, unchanged for 6-decimal USDG.
  const pricePerEditionWei = parseUnits(perEdition.toFixed(Math.min(decimals, 6)), decimals).toString();

  let uid: Hex;
  let txHash: Hex;
  let tokenId: string;
  let g5Terms: Pick<typeof listings.$inferInsert, "minPriceUsd" | "partnerFeeBps" | "royaltyBps" | "resaleFeeBps" | "resalePartnerBps" | "onSaleFrom" | "maxEditions" | "metadataUri" | "totalIvWei" | "partnerPayout"> | null = null;
  if (generation5) {
    // Every sale term goes into the attestation; the listing is written only after it, from what was recorded. A retry
    // after a failed listing reuses the record (impact_attestations) instead of making a second one.
    const partnerFeeBps = partnerRow ? partnerRow.feeBps : 0;
    const rec = await recordOrReuse(
      db,
      net,
      submissionId,
      {
        creator: ngo,
        ivDecimal: s.ivValue,
        metadataURI,
        priceUsd6: BigInt(pricePerEditionWei),
        claim: {
          proofLevel: proofLevel ? Number(proofLevel.slice(1)) : 0,
          methodologyVersion: s.methodologyVersion ?? "v0.1",
          validator: attestationValidator(actor),
          partner: partnerWallet ?? (zeroAddress as Hex),
          transferable: true,
        },
        terms: { maxEditions: MAX_EDITIONS_G5, partnerFeeBps, royaltyBps: RESALE_ROYALTY_BPS, resaleFeeBps: RESALE_FEE_BPS, resalePartnerBps: partnerRow ? RESALE_PARTNER_BPS : 0 },
      },
      { sign: signAttestation, broadcast: broadcastRaw, receipt: attestationReceipt, saleTerms: saleTermsOnChain, replaced: attestationReplaced } satisfies G5Chain,
    );
    uid = rec.uid;
    txHash = rec.txHash;
    tokenId = tokenIdFromUid(uid); // the attestation's UID as text, never a Number
    const t = rec.stored.terms;
    g5Terms = {
      minPriceUsd: t.minPriceUsd,
      partnerFeeBps: t.partnerFeeBps,
      royaltyBps: t.royaltyBps,
      resaleFeeBps: t.resaleFeeBps,
      resalePartnerBps: t.resalePartnerBps,
      onSaleFrom: new Date(onSaleFromSeconds(rec.attestedAt) * 1000),
      maxEditions: t.maxEditions,
      metadataUri: rec.stored.metadataURI,
      totalIvWei: ivToWei(rec.stored.impactValue).toString(),
      partnerPayout: rec.stored.partner === zeroAddress ? null : rec.stored.partner,
    };
  } else {
    ({ uid, txHash } = await attestImpact(net, ngo, s.ivValue, metadataURI, claimV2)); // platform attests provenance
    // assign the next on-chain tokenId off-chain (collection materializes on first redeem)
    const [{ m }] = await db
      .select({ m: sql<string>`coalesce(max(${listings.tokenId}), 0)` })
      .from(listings)
      .where(eq(listings.chainId, net.chain.id));
    const last = BigInt(m ?? "0");
    const floor = BigInt(net.tokenIdFloor ?? 0);
    tokenId = ((last > floor ? last : floor) + 1n).toString();
  }

  const listing: typeof listings.$inferInsert = {
    submissionId,
    chainId: net.chain.id,
    tokenId,
    totalIvWei: g5Terms?.totalIvWei ?? ivToWei(s.ivValue).toString(),
    maxEditions: g5Terms?.maxEditions ?? MAX_EDITIONS,
    pricePerEdition: pricePerEditionWei,
    currency,
    beneficiary: ngo,
    easUid: uid,
    metadataUri: g5Terms?.metadataUri ?? metadataURI,
    priceUsd: priceV02 ? priceV02.totalUsd.toFixed(4) : null,
    priceModelVersion: priceV02 ? priceV02.modelVersion : null,
    partnerId,
    partnerPayout: g5Terms ? g5Terms.partnerPayout : partnerWallet,
    ...(g5Terms ? { minPriceUsd: g5Terms.minPriceUsd, partnerFeeBps: g5Terms.partnerFeeBps, royaltyBps: g5Terms.royaltyBps, resaleFeeBps: g5Terms.resaleFeeBps, resalePartnerBps: g5Terms.resalePartnerBps, onSaleFrom: g5Terms.onSaleFrom } : {}),
    nonce: 0,
    active: true,
    contractGeneration: contractGenerationOf(net),
  };
  if (!cleanup) {
    await db.insert(listings).values(listing);
  } else {
    // The registry row and the listing exist together or not at all.
    await db.transaction(async (tx) => {
      // An impact recorded again already holds its cleanup: the row goes back to "listed".
      const { source, submissionId: cleanupId } = cleanup.cleanup;
      const held = recordAgain
        ? await tx
            .update(externalCleanups)
            .set({ state: "listed", updatedAt: new Date() })
            .where(and(eq(externalCleanups.impactId, submissionId), eq(externalCleanups.source, source), eq(externalCleanups.submissionId, cleanupId)))
            .returning({ id: externalCleanups.id })
        : [];
      if (!held.length) await reserveCleanup(tx as unknown as DB, { ...reservationOf(cleanup), impactId: submissionId }, "listed");
      await tx.insert(listings).values(listing);
    });
  }

  return { network: net.key, tokenId, easUid: uid, attestTx: txHash, metadataURI, pricePerEditionWei, existing: false, partnerId };
}

// POST /api/verifications — validator decision. Approve registers the on-chain-ready listing (lazy mint).
export async function POST(req: Request) {
  const auth = await requireActor(req);
  if ("response" in auth) return auth.response;
  const actor = auth.actor;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const submissionId = body.submissionId;
  const decision = body.decision;
  if (
    typeof submissionId !== "string" ||
    (decision !== "approve" && decision !== "reject" && decision !== "request_info")
  ) {
    return NextResponse.json({ error: "submissionId and a valid decision are required" }, { status: 422 });
  }

  // v0.2 review fields: the proof level is set here and only here (never by the submitter or the AI);
  // ESM is the validator's confirmation of the open-data suggestion, clamped to 1.0..1.3.
  const proofLevel: ProofLevel | null = body.proofLevel === undefined || body.proofLevel === null ? null : parseProofLevel(body.proofLevel);
  if (body.proofLevel !== undefined && body.proofLevel !== null && !proofLevel) {
    return NextResponse.json({ error: "proofLevel must be one of P0, P1, P2, P3, P4" }, { status: 422 });
  }
  let esm: number | null = null;
  if (body.esm !== undefined && body.esm !== null) {
    if (typeof body.esm !== "number" || !Number.isFinite(body.esm) || body.esm < 1 || body.esm > 1.3) {
      return NextResponse.json({ error: "esm must be a number from 1.0 to 1.3" }, { status: 422 });
    }
    esm = clampEsm(body.esm);
  }

  const db = await getDb();
  const [target] = await db.select().from(impactSubmissions).where(eq(impactSubmissions.id, submissionId)).limit(1);
  if (!target) return NextResponse.json({ error: "submission not found" }, { status: 404 });
  // A decision (approve, reject, ask for more proof) is made only on an impact that is waiting for one. A rejected impact
  // comes back to this state when its creator sends it again; a tokenized one is already listed and leaves through the
  // withdrawal path, never through a reject. Checked before anything changes, so a refused call leaves no trace.
  // The one exception: a withdrawn generation 5 impact may be approved (recorded) again.
  const again = decision === "approve" && target.status === "tokenized" && (await recordableAgain(db, submissionId));
  // An admin approved the withdrawal, so only an admin may undo it by recording the impact again.
  if (again && actor.role !== "admin") return NextResponse.json({ error: "this impact was withdrawn; only an admin can approve it again" }, { status: 403 });
  if (target.status !== "pending_verification" && !again) {
    return NextResponse.json(
      { error: `this impact is already ${target.status === "tokenized" ? "approved and listed" : target.status === "verified" ? "approved" : target.status === "rejected" ? "rejected" : "in status " + target.status}; a decision can only be made on an impact that is waiting for review`, current: target.status },
      { status: 409 },
    );
  }
  // Who may decide (mainnet plan 5.4). Checked before anything changes, so a refused call leaves no trace.
  // The one network this report is listed on; generation 5 contracts are the ones that refuse the shared code.
  const listedNet = target.chainId == null ? getNetwork(DEFAULT_NETWORK_KEY) : networkByChainId(target.chainId);
  const generation5 = isGeneration5(listedNet);
  const shared = sharedCodeError(actor, generation5 ? 5 : 0);
  if (shared) return NextResponse.json({ error: shared }, { status: 403 });
  if (decision === "approve") {
    const [org] = await db.select({ wallet: organizations.walletAddress }).from(organizations).where(eq(organizations.id, target.orgId)).limit(1);
    // The payout wallet is the organisation's wallet (the one that signed the report).
    const self = selfApprovalError(actor, { submittedBy: target.submittedBy, orgWallet: org?.wallet ?? null, payoutWallet: org?.wallet ?? null });
    if (self) return NextResponse.json({ error: self }, { status: 403 });
    if (generation5) {
      // Refused before the decision is recorded: a generation 5 record without an Impact Value could never be sold.
      if (!(Number(target.ivValue) > 0)) return NextResponse.json({ error: NO_IV }, { status: 422 });
      const unsigned = payoutConfirmError({ submitSignature: target.submitSignature, submittedBy: target.submittedBy, payoutWallet: org?.wallet ?? null });
      if (unsigned) return NextResponse.json({ error: unsigned }, { status: 422 });
    }
  }
  // The public reason (shown on the impact page to the creator and buyers): required for a rejection and for a request.
  // Internal notes are a separate field (internalNote) and are never public.
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > MAX_REASON_CHARS) return NextResponse.json({ error: `the reason is limited to ${MAX_REASON_CHARS} characters` }, { status: 422 });
  if ((decision === "reject" || decision === "request_info") && note.length < MIN_REASON_CHARS) {
    return NextResponse.json({ error: "a public reason is required to reject or to request more proof (the impact creator and buyers will read it)" }, { status: 422 });
  }
  const internalNote = typeof body.internalNote === "string" ? body.internalNote.trim() : "";
  if (internalNote.length > 4000) return NextResponse.json({ error: "an internal note is limited to 4000 characters" }, { status: 422 });
  const isV02 = target.methodologyVersion === "v0.2";
  if (decision === "approve" && isV02 && !isListable(proofLevel ?? parseProofLevel(target.proofLevel))) {
    return NextResponse.json({ error: "set a proof level P1–P4 before approving (P0 is not listed)" }, { status: 422 });
  }
  // An approval by a signed-in validator is signed with their wallet (no fee, nothing on-chain): the signature names
  // exactly this decision and the creator's signature over the report, and goes into the token's metadata. Checked
  // before anything changes. The shared access code has no wallet and cannot sign.
  let approval: SignedApproval | null = null;
  if (decision === "approve" && actor.via === "session") {
    if (!actor.wallet) return NextResponse.json({ error: "sign the approval with your validator wallet" }, { status: 401 });
    const listedOn = target.chainId == null ? getNetwork(DEFAULT_NETWORK_KEY) : networkByChainId(target.chainId);
    const checked = await checkApproval(body.approval, {
      wallet: actor.wallet,
      chainId: listedOn?.chain.id ?? -1,
      submissionId,
      proofLevel: proofLevel ?? parseProofLevel(target.proofLevel) ?? null,
      esm,
      partnerId: typeof body.partnerId === "string" ? body.partnerId : null,
      creatorSignature: target.submitSignature ?? null,
    });
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 401 });
    if (!(await consumeNonce(checked.nonce))) return NextResponse.json({ error: "this approval signature was already used or has expired; sign it again" }, { status: 401 });
    approval = { ...checked, wallet: actor.wallet.toLowerCase() };
  }

  if (isV02 && (proofLevel || esm !== null)) {
    const patch: Partial<typeof impactSubmissions.$inferInsert> = { updatedAt: new Date() };
    if (proofLevel) patch.proofLevel = proofLevel;
    if (esm !== null) {
      // Rescore with the confirmed ESM; the formula and tables stay v0.2, only the context changes.
      const ctx = { ...((target.context ?? {}) as ImpactContextV02), esm };
      const iv = computeImpactValueV02((target.extractedActions ?? []) as ExtractedActionV02[], ctx);
      Object.assign(patch, {
        context: ctx,
        ivResult: iv,
        ivValue: iv.impactValue.toFixed(4),
        domainScores: iv.domainScores,
        frameworkTags: iv.frameworkTags,
      });
    }
    await db.update(impactSubmissions).set(patch).where(eq(impactSubmissions.id, submissionId));
    if (proofLevel) {
      await logAction(db, actor, {
        action: "set_proof_level",
        objectType: "impact",
        objectId: submissionId,
        before: { proofLevel: target.proofLevel },
        after: { proofLevel },
      });
    }
    if (esm !== null) {
      await logAction(db, actor, {
        action: "set_esm",
        objectType: "impact",
        objectId: submissionId,
        before: { esm: (target.context as { esm?: number } | null)?.esm ?? null, impactValue: target.ivValue },
        after: { esm, impactValue: patch.ivValue ?? null },
      });
    }
  }

  // The ONE network this report is listed on: the one chosen at submission (legacy rows without a network ->
  // default). Resolved before the decision is recorded so a refused approval leaves no trace.
  let net: Network | undefined;
  if (decision === "approve" && onchainEnabled()) {
    const [sub] = await db
      .select({ chainId: impactSubmissions.chainId })
      .from(impactSubmissions)
      .where(eq(impactSubmissions.id, submissionId))
      .limit(1);
    if (!sub) return NextResponse.json({ error: "submission not found" }, { status: 404 });
    net = sub.chainId == null ? getNetwork(DEFAULT_NETWORK_KEY) : networkByChainId(sub.chainId);
    if (!net || !isNetworkKey(net.key)) {
      return NextResponse.json({ error: `network ${sub.chainId} is not enabled` }, { status: 422 });
    }
  }
  // Optional partner share for this listing (RegenPrimarySale v2 only). Checked before the decision is recorded.
  let partnerId: string | null = null;
  if (decision === "approve" && net && body.partnerId !== undefined && body.partnerId !== null) {
    if (typeof body.partnerId !== "string" || !UUID_RE.test(body.partnerId)) {
      return NextResponse.json({ error: "partnerId must be a partner id" }, { status: 422 });
    }
    const [p] = await db.select().from(partners).where(eq(partners.id, body.partnerId)).limit(1);
    if (!p) return NextResponse.json({ error: "partner not found or not active" }, { status: 422 });
    // The creator named it, the partner confirmed, the creator is not the partner (partner programme 3.5).
    const [creator] = await db.select({ wallet: organizations.walletAddress }).from(organizations).where(eq(organizations.id, target.orgId)).limit(1);
    const attach = await attachCheck(db, p, { id: submissionId, claimedPartnerId: target.claimedPartnerId, submitSignature: target.submitSignature }, creator?.wallet ?? "");
    if (!attach.ok) return NextResponse.json({ error: attach.error }, { status: 422 });
    // For a partner with its own record, the record read below is its confirmation.
    if (attach.kind === "machine" && (body.cleanup === undefined || body.cleanup === null)) {
      return NextResponse.json({ error: `type the ${p.name} cleanup number: without the record the impact is verified without a partner` }, { status: 422 });
    }
    const bad = partnerShareError(p);
    if (bad) return NextResponse.json({ error: bad }, { status: 422 });
    if (net.primarySaleVersion < 2) {
      return NextResponse.json({ error: `partner share is not available on ${net.chain.name} yet` }, { status: 422 });
    }
    // A contract partner may reject native payouts and block every sale of the listing (docs/AUDIT.md).
    if (contractGenerationOf(net) < 4 && net.saleCurrency.address === NATIVE && (await hasCode(net, p.payoutAddress as Hex))) {
      return NextResponse.json({ error: "a contract partner address needs a stablecoin listing" }, { status: 422 });
    }
    partnerId = p.id;
  }
  // A DeCleanup cleanup behind this impact (optional, typed by the validator). Read from its chain and checked before
  // the decision is recorded; it is registered together with the listing, and then can never be used again.
  let cleanup: CleanupSale | null = null;
  if (decision === "approve" && body.cleanup !== undefined && body.cleanup !== null) {
    const ref = parseCleanupRef(body.cleanup);
    if (!ref) return NextResponse.json({ error: "the DeCleanup cleanup must be a chain and a cleanup number" }, { status: 422 });
    if (!net) return NextResponse.json({ error: "a cleanup is registered only when the impact is listed, and listing is off here" }, { status: 422 });
    const [p] = partnerId ? await db.select({ name: partners.name }).from(partners).where(eq(partners.id, partnerId)).limit(1) : [];
    if (!p || !isDeCleanupPartner(p.name)) return NextResponse.json({ error: "choose the partner DeCleanup to register a cleanup" }, { status: 422 });
    const [creator] = await db.select({ wallet: organizations.walletAddress }).from(organizations).where(eq(organizations.id, target.orgId)).limit(1);
    const checked = await checkCleanupSale(db, { id: submissionId, submittedBy: target.submittedBy, chainId: target.chainId, payoutWallet: creator?.wallet ?? "" }, ref);
    if (!checked.ok) {
      if (checked.duplicate) await noteDuplicateCleanup(db, checked.duplicate.refused, checked.duplicate.holder.id);
      return NextResponse.json({ error: checked.error }, { status: checked.status });
    }
    cleanup = checked;
    cleanup.cleanup.approvalTx = await findApprovalTx(checked.cleanup);
  }
  if (decision === "reject") {
    // Stored proof page text is deleted when an impact is rejected (fingerprints and results stay). If this fails,
    // nothing is rejected yet and the validator can try again.
    try {
      await db.update(proofPages).set({ pageText: null, facts: null }).where(eq(proofPages.submissionId, submissionId));
    } catch (e) {
      console.error("proof text cleanup failed", e instanceof Error ? e.message : e);
      return NextResponse.json({ error: "could not delete the stored proof text; the impact was not rejected, try again" }, { status: 500 });
    }
  }
  await db.insert(verifications).values({
    submissionId,
    validatorId: actor.userId,
    decision,
    note: note || null,
    ...(approval ? { signedDecision: approval.decision, signedBy: approval.wallet, signMessage: approval.message, signature: approval.signature } : {}),
  });
  if (internalNote) {
    const [n] = await db
      .insert(reviewNotes)
      .values({ submissionId, authorId: actor.userId, authorName: actor.name ?? (actor.via === "shared" ? "shared access code" : null), authorWallet: actor.wallet, body: internalNote })
      .returning({ id: reviewNotes.id });
    await logAction(db, actor, { action: "add_note", objectType: "impact", objectId: submissionId, after: { noteId: n.id, characters: internalNote.length } });
  }
  const logDecision = (extra: { after?: unknown; error?: string }) =>
    logAction(db, actor, { action: decision, objectType: "impact", objectId: submissionId, before: { status: target.status }, note: note || null, ...extra });

  if (decision === "reject") {
    await db.update(impactSubmissions).set({ status: "rejected", updatedAt: new Date() }).where(eq(impactSubmissions.id, submissionId));
    await logDecision({ after: { status: "rejected" } });
    return NextResponse.json({ ok: true, status: "rejected" });
  }
  if (decision === "request_info") {
    await logDecision({ after: { status: target.status } }); // asking for more proof changes no status
    return NextResponse.json({ ok: true, status: "pending_verification" });
  }

  // approve: attest + list on that one network only (never mirrored onto other chains).
  if (onchainEnabled() && net) {
    let result;
    try {
      result = await registerListing(db, net, submissionId, partnerId, actor, approval, cleanup);
      // The partner's side of the attachment, for a record our server read itself: kept only once it is listed.
      if (cleanup && partnerId && result.partnerId === partnerId) {
        await db.insert(partnerConfirmations).values({
          submissionId,
          partnerId,
          kind: "machine",
          answer: "ours",
          sourceRef: { source: cleanup.cleanup.source, chainId: cleanup.cleanup.chainId, id: cleanup.cleanup.submissionId, ownership: cleanup.ownership },
          reportSignature: target.submitSignature,
        });
      }
    } catch (e) {
      // Keep it in the queue so the reviewer sees the failure and can retry (re-approving is idempotent).
      const error = e instanceof Error ? e.message.slice(0, 300) : "listing failed";
      await logDecision({ error: `listing on ${net.key} failed: ${error}`, after: { network: net.key, partnerId } });
      return NextResponse.json({ error: `Approved, but listing on ${net.chain.name} failed: ${error}` }, { status: e instanceof CleanupTakenError ? 409 : 502 });
    }
    await db.update(impactSubmissions).set({ status: "tokenized", updatedAt: new Date() }).where(eq(impactSubmissions.id, submissionId));
    await logDecision({
      after: {
        status: "tokenized",
        network: result.network,
        tokenId: result.tokenId,
        easUid: result.easUid,
        partnerId: result.partnerId,
        existing: result.existing,
        ...(cleanup ? { cleanup: { source: cleanup.cleanup.source, id: cleanup.cleanup.submissionId, ownership: cleanup.ownership } } : {}),
      },
    });
    return NextResponse.json({ ok: true, status: "tokenized", listings: [{ ok: true, ...result }] });
  }
  await db.update(impactSubmissions).set({ status: "verified", updatedAt: new Date() }).where(eq(impactSubmissions.id, submissionId));
  await logDecision({ after: { status: "verified", partnerId } });
  return NextResponse.json({ ok: true, status: "verified" });
}
