// Rules for who may decide on an impact (mainnet plan 5.4). Pure functions, unit-tested without a database.
import type { Actor } from "./validator-auth";

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A validator never approves an impact they sent or that pays them: refuse when the validator's wallet is the wallet that
 * signed the report, the organisation's wallet or the payout wallet (the payout wallet is the organisation's wallet).
 * A member of a partner's team is not refused for that reason alone: only their own impact is.
 * Several wallets of one person cannot be detected here; the validators' written rules cover that.
 */
export function selfApprovalError(actor: Pick<Actor, "wallet">, impact: { submittedBy: string | null; orgWallet: string | null; payoutWallet: string | null }): string | null {
  if (!actor.wallet) return null;
  if (same(actor.wallet, impact.submittedBy) || same(actor.wallet, impact.orgWallet) || same(actor.wallet, impact.payoutWallet)) {
    return "you cannot approve an impact you sent or that is paid to your wallet; another validator has to decide";
  }
  return null;
}

/** Generation 5 listings take decisions from a signed-in validator only: the shared access code identifies nobody. */
export function sharedCodeError(actor: Pick<Actor, "via">, generation: number): string | null {
  return generation === 5 && actor.via === "shared" ? "decisions on these contracts need a personal validator sign-in; the shared access code is not accepted" : null;
}

/**
 * Generation 5: the payout wallet is fixed by the attestation for good, so the impact creator must have signed the report
 * with it (the signature says every sale pays this wallet and that it cannot be changed later).
 */
export function payoutConfirmError(impact: { submitSignature: string | null; submittedBy: string | null; payoutWallet: string | null }): string | null {
  if (!impact.submitSignature || !impact.submittedBy) return "the impact creator has not signed this report with the payout wallet; ask them to send it again";
  if (!same(impact.submittedBy, impact.payoutWallet)) return "the report was signed by another wallet than the payout wallet; the payout wallet cannot be changed after approval";
  return null;
}
