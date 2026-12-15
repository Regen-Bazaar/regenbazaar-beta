// What a partner member signs about a claimed impact. Shared by the cabinet (which shows it and signs it) and the
// server (which builds it again and compares).

export type PartnerAnswer = "ours" | "not_ours";
export const REASON_MAX = 300;

export function answerSentence(a: { answer: PartnerAnswer; partner: string; title: string; reason: string }): string {
  return a.answer === "ours"
    ? `This impact came through ${a.partner}: ${a.title}.`
    : `This impact did not come through ${a.partner}: ${a.title}. Reason: ${a.reason}`;
}

/** The exact text the member's wallet signs. The nonce is spent once. */
export function answerText(a: { answer: PartnerAnswer; partner: string; title: string; reason: string; submissionId: string; creator: string; nonce: string }): string {
  return [answerSentence(a), "", `Impact: ${a.submissionId}`, `Impact creator: ${a.creator.toLowerCase()}`, `Nonce: ${a.nonce}`].join("\n");
}
