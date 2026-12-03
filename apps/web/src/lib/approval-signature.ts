// A validator's signed approval: POST /api/verifications { decision: "approve", ..., approval: { decision, message,
// signature } }. Checks everything but the nonce store; the caller spends the nonce once its own checks pass.
import { checkSigned } from "./creator-auth";
import { normalizeWallet } from "./validator-auth";
import { APPROVE_STATEMENT, approvalDecision, approvalResource, type ApprovalFields } from "./validator-constants";

export type ApprovalCheck = { ok: true; decision: string; message: string; signature: string; nonce: string } | { ok: false; error: string };

export async function checkApproval(raw: unknown, expected: ApprovalFields & { wallet: string; chainId: number }, now = new Date()): Promise<ApprovalCheck> {
  const NOT_SIGNED = "sign the approval with your validator wallet";
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: NOT_SIGNED };
  const { decision, message, signature } = raw as Record<string, unknown>;
  if (typeof decision !== "string" || typeof message !== "string" || typeof signature !== "string") return { ok: false, error: NOT_SIGNED };
  if (decision.length > 2000 || message.length > 1000 || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return { ok: false, error: NOT_SIGNED };
  // The text signed must be exactly this decision: the level, ESM, partner and creator's signature applied now.
  if (decision !== approvalDecision(expected)) return { ok: false, error: "the signed approval does not match this decision; sign it again" };
  const r = await checkSigned(message, signature, { statement: APPROVE_STATEMENT, resources: [approvalResource(decision)] }, now);
  if (!r.ok) return { ok: false, error: "the approval signature is not valid; sign it again" };
  if (r.wallet !== normalizeWallet(expected.wallet)) return { ok: false, error: "sign the approval with the wallet you signed in with" };
  if (r.chainId !== expected.chainId) return { ok: false, error: "the approval was signed for another network; sign it again" };
  return { ok: true, decision, message, signature, nonce: r.nonce };
}
