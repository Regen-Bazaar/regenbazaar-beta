// What a partner owner signs to pause new impacts or to ask for the end. Shared by the cabinet (shows and signs it) and
// the server (builds it again and compares).

export type OwnerMove = "pause" | "end";
export const STATE_REASON_MAX = 300;

export function ownerMoveSentence(a: { move: OwnerMove; partner: string }): string {
  return a.move === "pause" ? `Pause new impacts for ${a.partner}. Impacts already on sale go on selling.` : `Ask Regen Bazaar to end the partnership with ${a.partner}. This cannot be undone.`;
}

/** The exact text the owner's wallet signs. The nonce is spent once. */
export function ownerMoveText(a: { move: OwnerMove; partner: string; partnerId: string; reason: string; nonce: string }): string {
  return [ownerMoveSentence(a), ...(a.move === "end" && a.reason ? ["", `Reason: ${a.reason}`] : []), "", `Partner: ${a.partnerId.toLowerCase()}`, `Nonce: ${a.nonce}`].join("\n");
}
