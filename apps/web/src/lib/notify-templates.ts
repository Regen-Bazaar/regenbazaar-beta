// The text of every partner notice (partner-notifications 2 and 6). Text first, one link to the cabinet (the address
// confirmation's own link is the only other kind). Never: a link that signs, approves or cancels anything, an amount, a
// full wallet address, another person's data. The subject is fixed; a partner's name is only in the body.
import { siteUrl } from "./site";
import { FIXED_LINE_TEXT } from "./partner-notice-text";

export type NoticeKind =
  | "email_confirm"
  | "email_change_asked"
  | "partner_wallet_request"
  | "partner_wallet_confirm"
  | "partner_wallet_decline"
  | "partner_wallet_cancel"
  | "partner_stop_ask"
  | "partner_suspend"
  | "partner_resume"
  | "partner_member_add"
  | "partner_member_remove"
  | "member_added_you"
  | "member_removed_you"
  | "partner_close"
  | "partner_pause"
  | "partner_reopen"
  | "partner_end_ask"
  | "partner_end_cancel"
  | "partner_end"
  | "partner_profile_approve"
  | "partner_profile_refuse"
  | "withdraw_approve"
  | "claim_named"
  | "claim_verified"
  | "claim_rejected";

/** Which switch controls a kind; null = a security notice, always sent. */
export const SWITCH_OF: Partial<Record<NoticeKind, "claims" | "profile" | "impacts">> = {
  claim_named: "claims",
  claim_verified: "claims",
  claim_rejected: "claims",
  partner_profile_approve: "profile",
  partner_profile_refuse: "profile",
  withdraw_approve: "impacts",
};

type Tab = "overview" | "impacts" | "profile" | "team";
const T: Record<Exclude<NoticeKind, "email_confirm">, { subject: string; tab: Tab; line: (p: string) => string; check?: string }> = {
  email_change_asked: { subject: "Your email address in the partner cabinet was changed", tab: "team", line: () => "A new email address was given in your name in the partner cabinet. Until it is confirmed, notices keep coming here.", check: "If this was not you, open the cabinet and remove the address, and write to Regen Bazaar." },
  partner_wallet_request: { subject: "A change of the payout wallet was asked", tab: "team", line: (p) => `A change of the payout wallet of ${p} was asked. It waits 48 hours before it can start.`, check: "If you did not expect this, open the cabinet now and write to Regen Bazaar before the wait ends." },
  partner_wallet_confirm: { subject: "A change of the payout wallet was confirmed", tab: "team", line: (p) => `Regen Bazaar confirmed the change of the payout wallet of ${p}. It starts when its 48 hours have passed.`, check: "If you did not expect this, open the cabinet now and write to Regen Bazaar." },
  partner_wallet_decline: { subject: "A change of the payout wallet was declined", tab: "team", line: (p) => `Regen Bazaar declined the change of the payout wallet of ${p}. The wallet stays as it was.` },
  partner_wallet_cancel: { subject: "A change of the payout wallet was taken back", tab: "team", line: (p) => `An owner of ${p} took back the change of the payout wallet. The wallet stays as it was.` },
  partner_stop_ask: { subject: "Sales were asked to stop because a wallet is lost", tab: "team", line: (p) => `An owner of ${p} asked Regen Bazaar to stop the sales, because the old payout wallet is lost.`, check: "If you did not expect this, open the cabinet and write to Regen Bazaar." },
  partner_suspend: { subject: "Sales were stopped by Regen Bazaar", tab: "overview", line: (p) => `Regen Bazaar stopped the sales of the impacts that come through ${p}. The reason is in the cabinet.` },
  partner_resume: { subject: "Sales were resumed", tab: "overview", line: (p) => `Regen Bazaar resumed the sales of the impacts that come through ${p}.` },
  partner_member_add: { subject: "A person was added to the team", tab: "team", line: (p) => `A person was added to the team of ${p}.`, check: "If you did not expect this, open the cabinet and check the team." },
  partner_member_remove: { subject: "A person was removed from the team", tab: "team", line: (p) => `A person was removed from the team of ${p}.`, check: "If you did not expect this, open the cabinet and check the team." },
  member_added_you: { subject: "You were added to a partner team", tab: "overview", line: (p) => `You were added to the team of ${p} in the Regen Bazaar partner cabinet.` },
  member_removed_you: { subject: "You were removed from a partner team", tab: "overview", line: (p) => `You were removed from the team of ${p} in the Regen Bazaar partner cabinet. You no longer have access to it.`, check: "If you did not expect this, write to Regen Bazaar." },
  partner_close: { subject: "New impacts were paused", tab: "overview", line: (p) => `New impacts through ${p} are paused. Impacts already on sale go on selling.` },
  partner_pause: { subject: "Sales were paused", tab: "overview", line: (p) => `The sales of ${p} were paused.` },
  partner_reopen: { subject: "New impacts were reopened", tab: "overview", line: (p) => `${p} takes new impacts again.` },
  partner_end_ask: { subject: "An owner asked to end the partnership", tab: "overview", line: (p) => `An owner of ${p} asked Regen Bazaar to end the partnership.`, check: "If you did not expect this, open the cabinet and write to Regen Bazaar." },
  partner_end_cancel: { subject: "The ask to end the partnership was taken back", tab: "overview", line: (p) => `An owner of ${p} took back the ask to end the partnership.` },
  partner_end: { subject: "The partnership ended", tab: "overview", line: (p) => `The partnership of ${p} with Regen Bazaar ended.` },
  partner_profile_approve: { subject: "Your public page was published", tab: "profile", line: (p) => `Regen Bazaar read the changes to the public page of ${p} and published them.` },
  partner_profile_refuse: { subject: "Your public page changes were refused", tab: "profile", line: (p) => `Regen Bazaar read the changes to the public page of ${p} and refused them. The reason is in the cabinet.` },
  claim_named: { subject: "An impact creator named your partnership for an impact", tab: "impacts", line: (p) => `An impact creator named ${p} for an impact. It waits for the answer of a member of the team.` },
  claim_verified: { subject: "An impact that came through your partnership was verified", tab: "impacts", line: (p) => `An impact that came through ${p} was verified by Regen Bazaar.` },
  claim_rejected: { subject: "An impact that came through your partnership was rejected", tab: "impacts", line: (p) => `An impact that came through ${p} was rejected by Regen Bazaar. The reason is in the cabinet.` },
  withdraw_approve: { subject: "A claimed impact was withdrawn", tab: "impacts", line: (p) => `An impact that came through ${p} was withdrawn from sale.` },
};

const stamp = (d: Date) => `${d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;

export interface NoticeInput {
  kind: NoticeKind;
  partnerId: string | null;
  partnerName: string;
  at: Date;
  token?: string; // email_confirm only
}

/** The partner's name as shown in a notice: one line, no link and no full wallet address, at most 80 characters. */
export const shownName = (name: string) =>
  name.replace(/\s+/g, " ").replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, "").replace(/\b(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\S*/gi, "").replace(/0x[0-9a-fA-F]{40}/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "your partner";

export function buildNotice(n: NoticeInput): { subject: string; text: string } {
  if (n.kind === "email_confirm") {
    return {
      subject: "Confirm your email for Regen Bazaar",
      text: [
        "Someone, hopefully you, gave this address in a Regen Bazaar partner cabinet to get notices about the partner's account.",
        "",
        "To confirm that this address is yours, open this link and press the button on the page. You must be signed in with the same wallet:",
        `${siteUrl("/partner/email/confirm")}#t=${n.token ?? ""}`,
        "",
        "The link works once and for 24 hours. If you did not ask for this, ignore this message: nothing is switched on without it.",
        "",
        FIXED_LINE_TEXT,
      ].join("\n"),
    };
  }
  const t = T[n.kind];
  const link = siteUrl(`/partner?tab=${t.tab}${n.partnerId ? `&p=${n.partnerId}` : ""}`);
  return {
    subject: t.subject,
    text: [
      t.line(shownName(n.partnerName)),
      `When: ${stamp(n.at)}.`,
      ...(t.check ? ["", t.check] : []),
      "",
      "Open the cabinet yourself to see it:",
      link,
      "",
      FIXED_LINE_TEXT,
      "",
      "You get this because you gave this address in the partner cabinet. You can remove it there at any time.",
    ].join("\n"),
  };
}
