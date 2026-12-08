// The partner terms and the two messages a partner signs. Pure: the join page and the server build the very same
// strings, so a signature over another share, wallet or text never passes.
import { keccak256, stringToBytes } from "viem";
import { RESALE_PARTNER_BPS, RESALE_FEE_BPS, RESALE_ROYALTY_BPS, bpsToPercent, saleSplitBps } from "./partner-share";

export const TERMS_VERSION = 1;

export const PROMISES: [string, string][] = [
  ["Your records are true", "The people, dates and places are as written"],
  ["You tell us about a false record", "As soon as you find it"],
  ["The same work is sold only here", "One piece of work, one impact"],
];

export const OUR_RIGHTS: [string, string][] = [
  ["Pause new impacts from you", "What is on sale goes on selling"],
  ["Stop your sales while it checks a problem", "You see the reason"],
  ["End the partnership", "Impacts on sale still pay you"],
];

const pct = bpsToPercent; // carries the % sign

/** The full text of the terms for a share. Its fingerprint is part of what the partner signs. */
export function termsText(feeBps: number): string {
  const first = saleSplitBps(feeBps);
  const resaleSeller = 10_000 - RESALE_ROYALTY_BPS - RESALE_PARTNER_BPS - RESALE_FEE_BPS;
  const list = (rows: [string, string][]) => rows.map(([a, b]) => `- ${a}. ${b}.`).join("\n");
  return [
    `Regen Bazaar partner terms, version ${TERMS_VERSION}`,
    "",
    "Your share",
    `${pct(feeBps)} of each sale and ${pct(RESALE_PARTNER_BPS)} of each resale. The share never changes. It is paid to your payout wallet inside each purchase.`,
    `When a creator sells an edition: creator ${pct(first.creator)}, you ${pct(feeBps)}, Regen Bazaar ${pct(10_000 - first.creator - feeBps)}.`,
    `When a buyer sells it on later: seller ${pct(resaleSeller)}, creator ${pct(RESALE_ROYALTY_BPS)}, you ${pct(RESALE_PARTNER_BPS)}, Regen Bazaar ${pct(RESALE_FEE_BPS)}.`,
    "",
    "You promise",
    list(PROMISES),
    "",
    "Regen Bazaar may",
    list(OUR_RIGHTS),
    "",
  ].join("\n");
}

export const termsHash = (feeBps: number) => keccak256(stringToBytes(termsText(feeBps)));

/** The statement of the acceptance message: the wallet shows it as written. One line, ASCII, and no % sign (Sign-In with Ethereum does not allow it). */
export function acceptStatement(a: { partnerId: string; feeBps: number; payoutWallet: string }): string {
  return `I accept the Regen Bazaar partner terms, version ${TERMS_VERSION}. Partner ${a.partnerId.toLowerCase()}. Share ${a.feeBps / 100} percent (${a.feeBps} basis points) of each sale. Payout wallet ${a.payoutWallet.toLowerCase()}. Terms fingerprint ${termsHash(a.feeBps)}.`;
}

/** What another payout wallet signs to show that it is the partner's. */
export const walletStatement = (partnerId: string) => `This wallet receives the share of Regen Bazaar partner ${partnerId.toLowerCase()}.`;
