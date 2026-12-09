// What is signed to change a partner's payout wallet (step 9). Pure: the cabinet and the server build the same strings.
export const WALLET_CHANGE_HOURS = 48;
export const NETWORK_ALL = "all";

/** The statement of the owner's signed request: one line, ASCII, no % sign (Sign-In with Ethereum does not allow it). */
export function walletChangeStatement(a: { partnerId: string; from: string; to: string; network: string }): string {
  return `Change the payout wallet of Regen Bazaar partner ${a.partnerId.toLowerCase()} on ${a.network === NETWORK_ALL ? "all networks" : a.network} from ${a.from.toLowerCase()} to ${a.to.toLowerCase()}. The change starts ${WALLET_CHANGE_HOURS} hours after it is signed and applies only to impacts approved after it.`;
}

/** The exact text of the owner's ask to stop the sales of impacts that pay a lost wallet. The nonce is spent once. */
export function stopAskText(a: { partner: string; partnerId: string; wallet: string; impacts: number; nonce: string }): string {
  return [`${a.partner} asks Regen Bazaar to stop the sales of ${a.impacts} ${a.impacts === 1 ? "impact" : "impacts"} that pay ${a.wallet.toLowerCase()}. The wallet is lost.`, "", `Partner: ${a.partnerId.toLowerCase()}`, `Nonce: ${a.nonce}`].join("\n");
}
