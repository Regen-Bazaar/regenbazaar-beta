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

// Team actions that move money or power: creating a partner (its payout address and share), adding a team member,
// changing a role, removing a member, and approving the withdrawal of a token. The admin's wallet signs a Sign-In
// with Ethereum message whose only resource is the hash of the action text below. Fixed key order, so the browser
// and the server write the same text. Addresses are in lower case.
export const ACTION_STATEMENT = "Confirm this team action on Regen Bazaar.";
export const ACTION_RESOURCE_PREFIX = "urn:regenbazaar:action:";

export type TeamAction =
  | { action: "partner_create"; name: string; payoutAddress: string; feeBps: number }
  | { action: "validator_add"; wallet: string; name: string; role: string }
  | { action: "role_change"; userId: string; wallet: string; role: string }
  | { action: "validator_remove"; userId: string; wallet: string }
  | { action: "withdraw_approve" | "withdraw_reject"; requestId: string }
  | { action: "partner_pause" | "partner_resume" | "partner_reopen"; partnerId: string }
  | { action: "partner_close" | "partner_suspend" | "partner_end"; partnerId: string; reason: string }
  | { action: "partner_profile_approve" | "partner_profile_refuse"; partnerId: string; reason: string }
  | { action: "partner_wallet_confirm"; partnerId: string; requestId: string; payoutAddress: string; network: string }
  | { action: "partner_wallet_decline"; partnerId: string; requestId: string; reason: string }
  | { action: "partner_member_add"; partnerId: string; wallet: string; name: string; role: string }
  | { action: "partner_member_remove"; partnerId: string; wallet: string }
  | { action: "partner_invite"; name: string; kind: string; feeBps: number; slug: string; public: boolean }
  | { action: "partner_invite_link"; partnerId: string }
  | { action: "partner_activate"; partnerId: string; payoutAddress: string; feeBps: number; slug: string; public: boolean; acceptance: string };

export function teamActionText(a: TeamAction): string {
  switch (a.action) {
    case "partner_create":
      return JSON.stringify({ v: 1, action: a.action, name: a.name, payoutAddress: a.payoutAddress.toLowerCase(), feeBps: a.feeBps });
    case "validator_add":
      return JSON.stringify({ v: 1, action: a.action, wallet: a.wallet.toLowerCase(), name: a.name, role: a.role });
    case "role_change":
      return JSON.stringify({ v: 1, action: a.action, userId: a.userId, wallet: a.wallet.toLowerCase(), role: a.role });
    case "validator_remove":
      return JSON.stringify({ v: 1, action: a.action, userId: a.userId, wallet: a.wallet.toLowerCase() });
    case "withdraw_approve":
    case "withdraw_reject":
      return JSON.stringify({ v: 1, action: a.action, requestId: a.requestId });
    case "partner_pause":
    case "partner_resume":
    case "partner_reopen":
      return JSON.stringify({ v: 1, action: a.action, partnerId: a.partnerId });
    case "partner_close":
    case "partner_suspend":
    case "partner_end":
      return JSON.stringify({ v: 1, action: a.action, partnerId: a.partnerId.toLowerCase(), reason: a.reason });
    case "partner_profile_approve":
    case "partner_profile_refuse":
      return JSON.stringify({ v: 1, action: a.action, partnerId: a.partnerId.toLowerCase(), reason: a.reason });
    case "partner_wallet_confirm":
      return JSON.stringify({ v: 1, action: a.action, partnerId: a.partnerId.toLowerCase(), requestId: a.requestId.toLowerCase(), payoutAddress: a.payoutAddress.toLowerCase(), network: a.network });
    case "partner_wallet_decline":
      return JSON.stringify({ v: 1, action: a.action, partnerId: a.partnerId.toLowerCase(), requestId: a.requestId.toLowerCase(), reason: a.reason });
    case "partner_member_add":
      return JSON.stringify({ v: 1, action: a.action, partnerId: a.partnerId.toLowerCase(), wallet: a.wallet.toLowerCase(), name: a.name, role: a.role });
    case "partner_member_remove":
      return JSON.stringify({ v: 1, action: a.action, partnerId: a.partnerId.toLowerCase(), wallet: a.wallet.toLowerCase() });
    case "partner_invite":
      return JSON.stringify({ v: 1, action: a.action, name: a.name, kind: a.kind, feeBps: a.feeBps, slug: a.slug, public: a.public });
    case "partner_invite_link":
      return JSON.stringify({ v: 1, action: a.action, partnerId: a.partnerId.toLowerCase() });
    case "partner_activate":
      return JSON.stringify({ v: 1, action: a.action, partnerId: a.partnerId.toLowerCase(), payoutAddress: a.payoutAddress.toLowerCase(), feeBps: a.feeBps, slug: a.slug, public: a.public, acceptance: a.acceptance });
  }
}

export const actionResource = (text: string) => `${ACTION_RESOURCE_PREFIX}${keccak256(stringToBytes(text))}`;
