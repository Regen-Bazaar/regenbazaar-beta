// Generation 5: making the attestation for an approved impact, and reusing it when the listing could not be written.
// The attestation is written to impact_attestations the moment it exists and BEFORE its listing, so a retry never makes
// a second record for the same impact; recording an impact again is allowed only after the old record is marked
// withdrawn on the chain. The chain calls are passed in so the rules are tested without a network.
import { and, desc, eq, gte, inArray, isNull, lt, notExists } from "drizzle-orm";
import type { DB } from "@rb/db";
import { attestationClaims, impactAttestations, listings } from "@rb/db/schema";
import type { Hex } from "viem";
import { aboveFloor, minPriceFor, saleTermsError, tokenIdFromUid, type ImpactClaimV3Extra, type SaleTermsV3 } from "./generation5";
import type { Network } from "./networks";
import type { AttestReceipt, SaleTermsOnChain } from "./onchain";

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
  /** Signs the attestation transaction without sending it. */
  sign(net: Network, ngo: Hex, ivDecimal: string, metadataURI: string, extra: ImpactClaimV3Extra): Promise<{ txHash: Hex; rawTx: Hex }>;
  /** Sends signed bytes (sending them twice is harmless). */
  broadcast(net: Network, rawTx: Hex): Promise<void>;
  /** The outcome of a transaction; with `wait` it waits for it to be mined. */
  receipt(net: Network, txHash: Hex, wait: boolean): Promise<AttestReceipt>;
  saleTerms(net: Network, uid: Hex): Promise<SaleTermsOnChain>;
  /** True only when the signed bytes can never be mined: see `replacedOnEveryNode`. */
  replaced(net: Network, rawTx: Hex): Promise<boolean>;
}

/** What one node connection is asked before a saved transaction is given up. */
export interface NodeView {
  /** How many transactions of the address are finalized. */
  finalizedNonce(address: Hex): Promise<number>;
  /** True when the node knows a receipt; false when it says it knows none. A failed read throws. */
  hasReceipt(txHash: Hex): Promise<boolean>;
}

/**
 * True only when EVERY node shows the sender's finalized nonce above the transaction's nonce and none knows a receipt
 * for it: another transaction has used the slot for good. One lagging or unreachable node means "not proven". Each node
 * is asked for the nonce first: a node that has finalized that block also has the receipt of whatever filled the slot.
 */
export async function replacedOnEveryNode(nodes: NodeView[], txHash: Hex, from: Hex, nonce: number): Promise<boolean> {
  if (!nodes.length) return false;
  try {
    for (const n of nodes) {
      if ((await n.finalizedNonce(from)) <= nonce) return false;
      if (await n.hasReceipt(txHash)) return false;
    }
  } catch {
    return false;
  }
  return true;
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
 * A generation 5 impact whose newest listing is marked withdrawn may be approved again, although it is no longer
 * waiting for review. This only opens the door: the approval still asks the chain whether the old record is withdrawn.
 */
export async function recordableAgain(db: DB, submissionId: string): Promise<boolean> {
  const [l] = await db
    .select({ withdrawnAt: listings.withdrawnAt, generation: listings.contractGeneration })
    .from(listings)
    .where(eq(listings.submissionId, submissionId))
    .orderBy(desc(listings.createdAt))
    .limit(1);
  return !!l && l.generation === 5 && !!l.withdrawnAt;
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

/** How long a claim without a signed transaction blocks others: signing takes seconds, so a crash frees it quickly. */
export const CLAIM_LEASE_MS = 2 * 60_000;

const BUSY = "this impact is being recorded by another approval right now; wait a minute and try again";
const UNKNOWN = "a record of this impact was sent to the chain but its result is not known yet; it is not recorded again. Wait a few minutes and approve again, or ask the developer to check the transaction";

export const NO_IV = "this impact has an Impact Value of zero and cannot be listed; the report needs amounts that can be counted";

type Claim = typeof attestationClaims.$inferSelect;

/**
 * Takes the one claim on this impact (so two approvals at the same moment, on one or two web copies, cannot both
 * attest). Returns the claim to resume when an earlier try already signed a transaction, or null when a new claim was
 * made. A claim that only holds an intent and whose lease ran out (the earlier try crashed before signing, so nothing is
 * on the chain) is replaced.
 */
async function takeClaim(db: DB, chainId: number, submissionId: string, stored: StoredAttestation, now: Date): Promise<{ mine: Claim } | { resume: Claim }> {
  const fresh = () => db.insert(attestationClaims).values({ submissionId, chainId, status: "intent", terms: stored, leaseUntil: new Date(now.getTime() + CLAIM_LEASE_MS) }).onConflictDoNothing().returning();
  const [made] = await fresh();
  if (made) return { mine: made };
  const [open] = await db.select().from(attestationClaims).where(and(eq(attestationClaims.submissionId, submissionId), eq(attestationClaims.chainId, chainId), inArray(attestationClaims.status, ["intent", "sent"]))).limit(1);
  if (!open) {
    const [again] = await fresh(); // the other approval finished between the two reads
    if (again) return { mine: again };
    throw new Error(BUSY);
  }
  if (open.status === "sent") return { resume: open };
  const [expired] = await db.update(attestationClaims).set({ status: "failed", updatedAt: now }).where(and(eq(attestationClaims.id, open.id), eq(attestationClaims.status, "intent"), lt(attestationClaims.leaseUntil, now))).returning();
  if (!expired) throw new Error(BUSY);
  const [taken] = await fresh();
  if (!taken) throw new Error(BUSY);
  return { mine: taken };
}

/**
 * Sends the saved bytes. A node may refuse them because another transaction used their slot. The claim is closed only
 * when that is proven on every node; one node's word is not enough, because a lagging one may not show our own mined
 * transaction yet, and a second attestation would follow. Otherwise the claim stays "sent" and the result is unknown.
 * Any other failure leaves the claim as it is, so the retry sends the same bytes again.
 */
async function sendSaved(db: DB, net: Network, c: Pick<Claim, "id">, rawTx: Hex, chain: G5Chain): Promise<void> {
  try {
    await chain.broadcast(net, rawTx);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!/nonce too low|nonce has already been used|replacement transaction underpriced|already been used/i.test(msg)) throw e;
    if (!(await chain.replaced(net, rawTx))) throw new Error(UNKNOWN);
    await closeClaim(db, c.id, "failed");
    throw new Error("another transaction of the server took the place of this record; nothing was recorded, approve again to retry");
  }
}

const closeClaim = (db: DB, id: string, status: "done" | "failed") => db.update(attestationClaims).set({ status, updatedAt: new Date() }).where(eq(attestationClaims.id, id));

/** Saves the attestation row once; a second writer of the same record is ignored. */
async function saveAttestation(db: DB, submissionId: string, chainId: number, made: { uid: Hex; txHash: Hex; attestedAt: number }, stored: StoredAttestation) {
  await db.insert(impactAttestations).values({ submissionId, chainId, easUid: made.uid, txHash: made.txHash, attestedAt: new Date(made.attestedAt * 1000), terms: stored }).onConflictDoNothing();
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
  // The token contract refuses a record with no Impact Value only at the sale, so it must never be written: it could
  // not be sold, and reading its terms back would fail on every later try.
  if (!(Number(input.ivDecimal) > 0)) throw new Error(NO_IV);
  const startedAt = new Date();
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
      // The same for what the buyer is told and who is paid: an old proof level or Impact Value must not be listed.
      if (lower(stored.creator) !== lower(input.creator) || stored.proofLevel !== input.claim.proofLevel || Number(stored.impactValue) !== Number(input.ivDecimal)) {
        throw new Error("the payout wallet, proof level or Impact Value of this impact changed since it was recorded; withdraw the earlier record and record the impact again");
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
  const taken = await takeClaim(db, net.chain.id, submissionId, stored, new Date());
  if ("resume" in taken) {
    // An earlier try signed and may have sent a transaction. Look it up: a mined one becomes the record (and the retry
    // below reuses it); one that failed is closed; one with no result is never replaced by a new attestation.
    const c = taken.resume;
    const r = await chain.receipt(net, c.txHash as Hex, false);
    if (r.state === "unknown" && c.rawTx) {
      await sendSaved(db, net, c, c.rawTx as Hex, chain).catch((e) => {
        if (e instanceof Error && /took the place/.test(e.message)) throw e;
      }); // the same bytes again: cannot make a second record; a plain network failure is looked at through the result below
      const waited = await chain.receipt(net, c.txHash as Hex, true);
      if (waited.state === "unknown") throw new Error(UNKNOWN);
      return finishResume(db, net, submissionId, c, waited, input, chain);
    }
    if (r.state === "unknown") throw new Error(UNKNOWN);
    return finishResume(db, net, submissionId, c, r, input, chain);
  }
  const claim = taken.mine;
  // Another approval may have recorded (and even listed) this impact between the first look and the claim: look again
  // before signing anything. Any record made since this call began means someone else just did the work.
  const [fresher] = await db.select({ id: impactAttestations.id }).from(impactAttestations).where(and(eq(impactAttestations.submissionId, submissionId), eq(impactAttestations.chainId, net.chain.id), gte(impactAttestations.createdAt, startedAt))).limit(1);
  // A listing that is not withdrawn means another approval finished after this one read the old, withdrawn listing.
  const [live] = await db.select({ id: listings.id }).from(listings).where(and(eq(listings.submissionId, submissionId), eq(listings.chainId, net.chain.id), isNull(listings.withdrawnAt))).limit(1);
  if (fresher || live) {
    await closeClaim(db, claim.id, "failed");
    throw new Error("this impact was recorded by another approval just now");
  }
  let made: { uid: Hex; txHash: Hex; attestedAt: number };
  try {
    const signed = await chain.sign(net, input.creator, input.ivDecimal, input.metadataURI, claimOf(stored));
    // The hash and the signed bytes are saved BEFORE anything is sent: from here a crash cannot lose the record. If the
    // claim was replaced meanwhile (its lease ran out), nothing is sent.
    const [sent] = await db.update(attestationClaims).set({ status: "sent", txHash: signed.txHash, rawTx: signed.rawTx, updatedAt: new Date() }).where(and(eq(attestationClaims.id, claim.id), eq(attestationClaims.status, "intent"))).returning();
    if (!sent) throw new Error(BUSY);
    await sendSaved(db, net, sent, signed.rawTx, chain);
    const r = await chain.receipt(net, signed.txHash, true);
    if (r.state === "reverted") {
      await closeClaim(db, claim.id, "failed");
      throw new Error("the record transaction failed on the chain; nothing was recorded, approve again to retry");
    }
    if (r.state === "unknown") throw new Error(UNKNOWN); // stays "sent": the next try looks it up and never attests again
    made = { uid: r.uid, txHash: signed.txHash, attestedAt: r.attestedAt };
  } catch (e) {
    // Nothing was signed and saved as sent: free the claim at once (a crash does the same through the lease).
    const [still] = await db.select().from(attestationClaims).where(eq(attestationClaims.id, claim.id));
    if (still?.status === "intent") await closeClaim(db, claim.id, "failed");
    throw e;
  }
  // Written at once, before anything else can fail.
  await saveAttestation(db, submissionId, net.chain.id, made, stored);
  await closeClaim(db, claim.id, "done");
  const mismatch = checkAgainstChain(stored, await chain.saleTerms(net, made.uid));
  if (mismatch) throw new Error(`the new record cannot be sold: ${mismatch}; withdraw it and record the impact again`);
  return { uid: made.uid, txHash: made.txHash, attestedAt: made.attestedAt, stored, reused: false };
}

/** Ends a resumed claim: a mined transaction is saved and the impact is then handled as a reused record. */
async function finishResume(db: DB, net: Network, submissionId: string, c: Claim, r: AttestReceipt, input: Parameters<typeof recordOrReuse>[3], chain: G5Chain): Promise<Recorded> {
  if (r.state === "reverted") {
    await closeClaim(db, c.id, "failed");
    throw new Error("the earlier record transaction failed on the chain; nothing was recorded, approve again to retry");
  }
  if (r.state !== "mined") throw new Error(UNKNOWN);
  await saveAttestation(db, submissionId, net.chain.id, { uid: r.uid, txHash: c.txHash as Hex, attestedAt: r.attestedAt }, c.terms as StoredAttestation);
  await closeClaim(db, c.id, "done");
  // Another approval that resumed the same claim may already have listed it: then this one has nothing left to do, and
  // must never fall through to a new attestation.
  if (!(await unlistedAttestation(db, net.chain.id, submissionId))) throw new Error("this impact was recorded and listed by another approval just now");
  return recordOrReuse(db, net, submissionId, input, chain);
}

/** The token number of a recorded impact: its UID as exact decimal text. */
export const tokenIdOf = (r: Pick<Recorded, "uid">) => tokenIdFromUid(r.uid);
