// Generation 5: making the attestation for an approved impact, and reusing it when the listing could not be written.
// The attestation is written to impact_attestations the moment it exists and BEFORE its listing, so a retry never makes
// a second record for the same impact; recording an impact again is allowed only after the old record is marked
// withdrawn on the chain. The chain calls are passed in so the rules are tested without a network.
import { and, desc, eq, notExists } from "drizzle-orm";
import type { DB } from "@rb/db";
import { impactAttestations, listings } from "@rb/db/schema";
import type { Hex } from "viem";
import { aboveFloor, minPriceFor, saleTermsError, tokenIdFromUid, type ImpactClaimV3Extra, type SaleTermsV3 } from "./generation5";
import type { Network } from "./networks";
import type { SaleTermsOnChain } from "./onchain";

/** What was attested, kept as text (jsonb has no bigint) so a retry lists the impact exactly as it was recorded. */
export interface StoredAttestation {
  metadataURI: string;
  creator: Hex;
  impactValue: string; // decimal IV, as attested (scaled by 1e18 on the chain)
  proofLevel: number;
  methodologyVersion: string;
  validator: Hex;
  partner: Hex;
  transferable: boolean;
  terms: { maxEditions: number; minPriceUsd: string; partnerFeeBps: number; royaltyBps: number; resaleFeeBps: number; resalePartnerBps: number };
}

export interface G5Chain {
  attest(net: Network, ngo: Hex, ivDecimal: string, metadataURI: string, extra: ImpactClaimV3Extra): Promise<{ uid: Hex; txHash: Hex; attestedAt: number }>;
  saleTerms(net: Network, uid: Hex): Promise<SaleTermsOnChain>;
}

export interface Recorded {
  uid: Hex;
  txHash: Hex;
  attestedAt: number; // unix seconds
  stored: StoredAttestation;
  reused: boolean;
}

const lower = (a: string) => a.toLowerCase();

export const termsOf = (s: StoredAttestation): SaleTermsV3 => ({ ...s.terms, minPriceUsd: BigInt(s.terms.minPriceUsd) });
export const claimOf = (s: StoredAttestation): ImpactClaimV3Extra => ({
  proofLevel: s.proofLevel,
  methodologyVersion: s.methodologyVersion,
  validator: s.validator,
  partner: s.partner,
  transferable: s.transferable,
  terms: termsOf(s),
});

/**
 * An attestation of this impact on this network whose listing was never written (the listing step failed after the
 * attestation), newest first. The caller reuses it instead of attesting again.
 */
export async function unlistedAttestation(db: DB, chainId: number, submissionId: string) {
  const [row] = await db
    .select()
    .from(impactAttestations)
    .where(
      and(
        eq(impactAttestations.submissionId, submissionId),
        eq(impactAttestations.chainId, chainId),
        notExists(db.select({ x: listings.id }).from(listings).where(and(eq(listings.chainId, impactAttestations.chainId), eq(listings.easUid, impactAttestations.easUid)))),
      ),
    )
    .orderBy(desc(impactAttestations.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * The chain must hold the terms we attested (the token contract reverts when the record is unusable). A mismatch means a
 * record that cannot be sold: it is reported, never listed.
 */
export function checkAgainstChain(stored: StoredAttestation, onchain: SaleTermsOnChain): string | null {
  const t = stored.terms;
  if (onchain.withdrawn) return "this record is marked withdrawn on the chain";
  if (lower(onchain.creator) !== lower(stored.creator)) return "the chain holds another payout wallet than the one recorded";
  if (lower(onchain.partner) !== lower(stored.partner)) return "the chain holds another partner than the one recorded";
  if (onchain.partnerFeeBps !== t.partnerFeeBps) return "the chain holds another partner share than the one recorded";
  if (onchain.minPriceUsd !== BigInt(t.minPriceUsd)) return "the chain holds another minimum price than the one recorded";
  if (onchain.maxEditions !== BigInt(t.maxEditions)) return "the chain holds another edition count than the one recorded";
  return null;
}

/**
 * Records the impact on the chain, or reuses the record left by an earlier try. `priceUsd6` is the listing price per
 * edition (6 decimals); the minimum price is half of it. A reused record keeps its own minimum, and the listing price
 * must not be below it.
 */
export async function recordOrReuse(
  db: DB,
  net: Network,
  submissionId: string,
  input: { creator: Hex; ivDecimal: string; metadataURI: string; priceUsd6: bigint; claim: Omit<ImpactClaimV3Extra, "terms">; terms: Omit<SaleTermsV3, "minPriceUsd"> },
  chain: G5Chain,
): Promise<Recorded> {
  const left = await unlistedAttestation(db, net.chain.id, submissionId);
  if (left) {
    const stored = left.terms as StoredAttestation;
    const onchain = await chain.saleTerms(net, left.easUid as Hex);
    // An earlier record that was marked withdrawn is finished: a new one may be made. Any other fault stops here.
    if (!onchain.withdrawn) {
      if (!aboveFloor(input.priceUsd6, BigInt(stored.terms.minPriceUsd))) {
        throw new Error("the price is now below the minimum already recorded for this impact; withdraw that record and record the impact again");
      }
      // The record must be the one this approval would make: another partner or share means the approval changed since.
      if (lower(stored.partner) !== lower(input.claim.partner) || stored.terms.partnerFeeBps !== input.terms.partnerFeeBps) {
        throw new Error("the partner of this impact changed since it was recorded; withdraw the earlier record and record the impact again");
      }
      const bad = checkAgainstChain(stored, onchain);
      if (bad) throw new Error(`the earlier record of this impact cannot be used: ${bad}; withdraw it and record the impact again`);
      return { uid: left.easUid as Hex, txHash: left.txHash as Hex, attestedAt: Math.floor(left.attestedAt.getTime() / 1000), stored, reused: true };
    }
  }
  const terms: SaleTermsV3 = { ...input.terms, minPriceUsd: minPriceFor(input.priceUsd6) };
  const bad = saleTermsError(input.claim.partner, terms);
  if (bad) throw new Error(bad); // refused before anything is written to the chain: a wrong record costs 24 hours
  const stored: StoredAttestation = {
    metadataURI: input.metadataURI,
    creator: input.creator,
    impactValue: input.ivDecimal,
    proofLevel: input.claim.proofLevel,
    methodologyVersion: input.claim.methodologyVersion,
    validator: input.claim.validator,
    partner: input.claim.partner,
    transferable: input.claim.transferable,
    terms: { ...input.terms, minPriceUsd: terms.minPriceUsd.toString() },
  };
  const made = await chain.attest(net, input.creator, input.ivDecimal, input.metadataURI, claimOf(stored));
  // Written at once, before anything else can fail.
  await db.insert(impactAttestations).values({
    submissionId,
    chainId: net.chain.id,
    easUid: made.uid,
    txHash: made.txHash,
    attestedAt: new Date(made.attestedAt * 1000),
    terms: stored,
  });
  const mismatch = checkAgainstChain(stored, await chain.saleTerms(net, made.uid));
  if (mismatch) throw new Error(`the new record cannot be sold: ${mismatch}; withdraw it and record the impact again`);
  return { uid: made.uid, txHash: made.txHash, attestedAt: made.attestedAt, stored, reused: false };
}

/** The token number of a recorded impact: its UID as exact decimal text. */
export const tokenIdOf = (r: Pick<Recorded, "uid">) => tokenIdFromUid(r.uid);
