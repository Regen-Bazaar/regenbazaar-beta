// Contract generation 5 (TRWIV5, RegenPrimarySaleV4, AuthorizedAttesterResolverV2): what the site must get exactly
// right, kept free of database and network code so it is unit-tested directly. The attestation holds every sale
// term; the token number is the attestation's UID, and it is TEXT everywhere on the site (78 digits do not fit a Number).
import { encodeAbiParameters, isHex, size, toFunctionSelector, type Hex } from "viem";
import { PLATFORM_FEE_BPS } from "./partner-share";

/** ImpactClaim v3 attestation format, registered by DeployGeneration5. */
export const IMPACT_CLAIM_V3_SCHEMA =
  "address creator,uint256 impactValue,string metadataURI,uint8 proofLevel,string methodologyVersion,address validator,address partner,bool transferable,uint256 maxEditions,uint256 minPriceUsd,uint96 partnerFeeBps,uint96 royaltyBps,uint96 resaleFeeBps,uint96 resalePartnerBps";

const PARAMS = [
  { type: "address" },
  { type: "uint256" },
  { type: "string" },
  { type: "uint8" },
  { type: "string" },
  { type: "address" },
  { type: "address" },
  { type: "bool" },
  { type: "uint256" },
  { type: "uint256" },
  { type: "uint96" },
  { type: "uint96" },
  { type: "uint96" },
  { type: "uint96" },
] as const;

/** No mint before the attestation is this old (a constant of TRWIV5: MINT_DELAY). */
export const MINT_DELAY_SECONDS = 24 * 3600;
export const MAX_EDITIONS_G5 = 100;
const MAX_BPS = 1000; // partner fee, royalty, resale fee, resale partner share: each up to 10%
const MAX_RESALE_TOTAL_BPS = 1500;
const ZERO = "0x0000000000000000000000000000000000000000";

/** Sale terms written into the attestation; the contracts hold every sale to them. */
export interface SaleTermsV3 {
  maxEditions: number; // 1..100
  minPriceUsd: bigint; // per ONE edition, 6 decimals, above 0
  partnerFeeBps: number;
  royaltyBps: number;
  resaleFeeBps: number;
  resalePartnerBps: number;
}

export interface ImpactClaimV3Extra {
  proofLevel: number; // 1..4 for P1..P4; 0 = not graded
  methodologyVersion: string;
  validator: Hex;
  partner: Hex; // zero address = no partner
  transferable: boolean;
  terms: SaleTermsV3;
}

/**
 * Refuses terms the chain would accept but the sale contract would later refuse (a mistake costs a new attestation and
 * another 24 hours). Null when the terms are usable.
 */
export function saleTermsError(partner: string, t: SaleTermsV3): string | null {
  const ints = [t.maxEditions, t.partnerFeeBps, t.royaltyBps, t.resaleFeeBps, t.resalePartnerBps];
  if (!ints.every((n) => Number.isInteger(n) && n >= 0)) return "sale terms must be whole non-negative numbers";
  if (t.maxEditions < 1 || t.maxEditions > MAX_EDITIONS_G5) return `editions must be 1 to ${MAX_EDITIONS_G5}`;
  if (t.minPriceUsd <= 0n) return "the minimum price must be above zero";
  if (t.partnerFeeBps > MAX_BPS || t.royaltyBps > MAX_BPS || t.resaleFeeBps > MAX_BPS || t.resalePartnerBps > MAX_BPS) return "a share is above 10%";
  if (t.royaltyBps + t.resaleFeeBps + t.resalePartnerBps > MAX_RESALE_TOTAL_BPS) return "royalty and resale shares are above 15% together";
  if (t.partnerFeeBps + PLATFORM_FEE_BPS > MAX_RESALE_TOTAL_BPS) return "partner and platform fee are above 15% together";
  if (partner.toLowerCase() === ZERO && (t.partnerFeeBps !== 0 || t.resalePartnerBps !== 0)) return "a partner share needs a partner";
  return null;
}

/** ABI payload of an ImpactClaim v3 attestation (flat encoding, as TRWIV5.decodeClaim reads it). */
export function encodeImpactClaimV3(creator: Hex, impactValueWei: bigint, metadataURI: string, x: ImpactClaimV3Extra): Hex {
  if (!Number.isInteger(x.proofLevel) || x.proofLevel < 0 || x.proofLevel > 4) throw new Error("proof level must be 0..4");
  const bad = saleTermsError(x.partner, x.terms);
  if (bad) throw new Error(bad);
  const t = x.terms;
  return encodeAbiParameters(PARAMS, [
    creator,
    impactValueWei,
    metadataURI,
    x.proofLevel,
    x.methodologyVersion,
    x.validator,
    x.partner,
    x.transferable,
    BigInt(t.maxEditions),
    t.minPriceUsd,
    BigInt(t.partnerFeeBps),
    BigInt(t.royaltyBps),
    BigInt(t.resaleFeeBps),
    BigInt(t.resalePartnerBps),
  ]);
}

/** The token number of a generation 5 impact: the attestation's UID as a decimal text (never a Number). */
export function tokenIdFromUid(uid: string): string {
  if (!isHex(uid) || size(uid) !== 32) throw new Error("an attestation UID is 32 bytes");
  return BigInt(uid).toString();
}

/** Sales start this long after the attestation was made (unix seconds in, unix seconds out). */
export const onSaleFromSeconds = (attestedAtSeconds: number): number => attestedAtSeconds + MINT_DELAY_SECONDS;

/** Plain-words reasons for the contract's custom errors on generation 5 (the buyer or the site sees these). */
export const G5_ERRORS: Record<string, string> = {
  TokenIdNotUID: "the token number does not match its record",
  NotOnSaleYet: "this impact is not on sale yet: sales open 24 hours after it was recorded",
  ZeroMinPrice: "this impact has no usable minimum price and cannot be sold",
  PayeeNotCreator: "the payout wallet does not match the impact creator",
  PartnerTermsMismatch: "the partner terms do not match the record",
  PayerNotAllowed: "pay from the same wallet you asked to buy with",
  BelowMinPrice: "the price is below this impact's minimum",
  Mismatch: "the sale terms differ from what was recorded",
  ImpactIsWithdrawn: "this impact was withdrawn",
};

/**
 * A wallet or node message that carries one of the generation 5 contract errors, in plain words; else the message as it
 * came. Wallets often pass on only the error's four-byte code, so the code is recognised as well as the name.
 */
export function explainSaleError(message: string): string {
  for (const [name, words] of Object.entries(G5_ERRORS)) {
    if (new RegExp(`\\b${name}\\b|${toFunctionSelector(`${name}()`)}`).test(message)) return words;
  }
  return message;
}

/** The listing's USD price per edition (6 decimals) is above the attested floor. */
export const aboveFloor = (priceUsd6: bigint, minPriceUsd: bigint) => priceUsd6 >= minPriceUsd;

/** Minimum price at approval = half of the listing price (rounded down, never zero), 6 decimals per edition. */
export const minPriceFor = (priceUsd6: bigint): bigint => (priceUsd6 / 2n > 0n ? priceUsd6 / 2n : 1n);

export interface SaleGate {
  status: number;
  error: string;
  onSaleFrom?: string; // ISO time, when the refusal is "not yet"
}

/**
 * Whether a generation 5 listing may be signed for right now. `chain` is what the token contract says (the stop by the
 * Safe never touches our database first), `l` is the listing as attested. The later of the two start times counts.
 */
export function saleGate(
  l: { onSaleFrom: Date | null; minPriceUsd: string | null; pricePerEdition: string },
  chain: { withdrawn: boolean; onSaleFrom: number },
  nowSeconds: number,
): SaleGate | null {
  if (chain.withdrawn) return { status: 409, error: "this impact was withdrawn" };
  const openAt = Math.max(chain.onSaleFrom, l.onSaleFrom ? Math.floor(l.onSaleFrom.getTime() / 1000) : 0);
  if (nowSeconds < openAt) return { status: 409, error: G5_ERRORS.NotOnSaleYet, onSaleFrom: new Date(openAt * 1000).toISOString() };
  // pricePerEdition of a generation 5 listing is in USD with 6 decimals, like the minimum: compared exactly.
  if (l.minPriceUsd == null || !aboveFloor(BigInt(l.pricePerEdition), BigInt(l.minPriceUsd))) return { status: 409, error: G5_ERRORS.BelowMinPrice };
  return null;
}

/** A generation 5 voucher lives 10 minutes; a stop, a delisting or a limit change also cancels it on the chain (bumpNonce). */
export const G5_VOUCHER_LIFE_SECS = 600;

/** The wallet a generation 5 voucher is made out to: the buyer, as an address, or null when none was sent. */
export function buyerFromQuery(raw: string | null): `0x${string}` | null {
  return raw && /^0x[0-9a-fA-F]{40}$/.test(raw) && !/^0x0{40}$/.test(raw) ? (raw as `0x${string}`) : null;
}
