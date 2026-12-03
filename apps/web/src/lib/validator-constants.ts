// Shared by the server auth code and the sign-in screen (no Node imports here).
import { keccak256, stringToBytes } from "viem";

export const SIGN_IN_STATEMENT = "Sign in to Regen Bazaar as validator";
export const NONCE_TTL_MS = 5 * 60_000;

// Approving an impact: the validator's wallet signs a Sign-In with Ethereum message (no fee, nothing on-chain) whose
// only resource is the hash of the decision text below. The decision names the impact, the proof level it is listed
// at, the ESM, the partner and the creator's own signature, so the approval is tied to exactly what was sent.
export const APPROVE_STATEMENT = "Approve this impact for tokenization on Regen Bazaar. I checked its proof.";
export const APPROVAL_RESOURCE_PREFIX = "urn:regenbazaar:approval:";

export interface ApprovalFields {
  submissionId: string;
  proofLevel: string | null; // the level it is listed at
  esm: number | null; // the ESM confirmed with this decision, if any
  partnerId: string | null;
  creatorSignature: string | null; // the creator's signature over the report (null for reports sent before signing)
}

/** The decision text a validator signs: fixed key order, so the browser and the server write the same text. */
export function approvalDecision(f: ApprovalFields): string {
  return JSON.stringify({
    v: 1,
    decision: "approve",
    submissionId: f.submissionId,
    proofLevel: f.proofLevel,
    esm: f.esm,
    partnerId: f.partnerId,
    creatorSignature: f.creatorSignature,
  });
}

export const approvalResource = (decision: string) => `${APPROVAL_RESOURCE_PREFIX}${keccak256(stringToBytes(decision))}`;
