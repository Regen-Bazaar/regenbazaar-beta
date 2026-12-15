// Attaching an impact to a partner (partner programme 3.5). Three agree, each in its own way: the creator names the
// partner inside the signed report, the partner confirms (its record read by our server, or a member's signature),
// and the validator approves with that partner. Server only.
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { partnerConfirmations, partnerMembers, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { partnerWalletSet } from "./partner-wallet-set";
import { isDeCleanupPartner, SALE_CHAIN_IDS } from "./decleanup/single-sale";
import type { PartnerAnswer } from "./partner-claim-text";

type Partner = typeof partners.$inferSelect;

/** machine: the partner has a record our server can read (DeCleanup). member: a team member signs. */
export type ConfirmationKind = "machine" | "member";
export const confirmationKind = (p: { name: string }): ConfirmationKind => (isDeCleanupPartner(p.name) ? "machine" : "member");

/** A record of a machine partner can only be read for impacts listed on these networks (null: any). */
const recordNetworks = (p: { name: string }): number[] | null => (confirmationKind(p) === "machine" ? SALE_CHAIN_IDS : null);

/** Takes new impacts: active and public. Everyone else cannot be claimed. */
const takesImpacts = (p: Partner) => p.active && p.status === "active" && p.public;

export interface OfferedPartner {
  id: string;
  slug: string;
  name: string;
  logoPath: string | null;
  feeBps: number;
  kind: ConfirmationKind;
  workNoun: string | null;
  chainIds: number[] | null;
  open: boolean; // false: public, but takes no new impacts now (named only when a draft already holds it)
}

export async function offeredPartners(db: DB): Promise<OfferedPartner[]> {
  const rows = await db.select().from(partners).where(eq(partners.public, true));
  return rows
    .filter((p) => p.slug && p.status !== "invited" && p.status !== "accepted")
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({ id: p.id, slug: p.slug as string, name: p.name, logoPath: p.logoPath, feeBps: p.feeBps, kind: confirmationKind(p), workNoun: p.workNoun, chainIds: recordNetworks(p), open: takesImpacts(p) }));
}

/** Why a report cannot name this partner on this network, or null. */
export async function claimRefusal(db: DB, partnerId: string, chainId: number): Promise<string | null> {
  const [p] = await db.select().from(partners).where(eq(partners.id, partnerId)).limit(1);
  // A partner that was never public reads like one that does not exist.
  if (!p || !p.public) return "this partner does not take new impacts";
  if (!takesImpacts(p)) return `${p.name} does not take new impacts now: choose again and sign again`;
  const nets = recordNetworks(p);
  if (nets && !nets.includes(chainId)) return `${p.name} records are listed on Celo only: switch the network, or send without a partner`;
  return null;
}

/** The creator is never the partner: not its payout wallet and not on its team. */
export async function creatorIsPartner(db: DB, p: { id: string; payoutAddress: string }, creator: string): Promise<"payout" | "member" | null> {
  const w = creator.toLowerCase();
  if (p.payoutAddress.toLowerCase() === w || (await partnerWalletSet(db, p.id)).has(w)) return "payout";
  const [m] = await db
    .select({ id: partnerMembers.id })
    .from(partnerMembers)
    .where(and(eq(partnerMembers.partnerId, p.id), eq(partnerMembers.wallet, w), isNull(partnerMembers.removedAt)))
    .limit(1);
  return m ? "member" : null;
}

export type Confirmation = typeof partnerConfirmations.$inferSelect;

/** The partner's latest answer to the report as it stands now. An answer to an earlier text counts for nothing. */
export async function currentAnswer(db: DB, impact: { id: string; submitSignature: string | null }, partnerId: string): Promise<Confirmation | null> {
  const rows = await db
    .select()
    .from(partnerConfirmations)
    .where(and(eq(partnerConfirmations.submissionId, impact.id), eq(partnerConfirmations.partnerId, partnerId)))
    .orderBy(desc(partnerConfirmations.createdAt));
  return rows.find((r) => r.reportSignature === impact.submitSignature) ?? null;
}

export interface ClaimedImpact {
  id: string;
  claimedPartnerId: string | null;
  submitSignature: string | null;
}

/**
 * The rules at approval, apart from the machine record (read by the approval route itself, which must be given it).
 * Returns the refusal, or the kind of confirmation that attaches.
 */
export async function attachCheck(db: DB, p: Partner, impact: ClaimedImpact, creator: string): Promise<{ ok: true; kind: ConfirmationKind } | { ok: false; error: string }> {
  const refuse = (error: string) => ({ ok: false as const, error });
  if (!p.active || p.status !== "active") return refuse("partner not found or not active");
  if (impact.claimedPartnerId !== p.id) return refuse(`the impact creator did not name ${p.name} in what they signed, so it cannot be attached`);
  const self = await creatorIsPartner(db, p, creator);
  if (self) return refuse(`the impact creator's wallet is ${self === "payout" ? `${p.name}'s payout wallet` : `in ${p.name}'s team`}: a partner cannot be the impact creator of the same impact`);
  const kind = confirmationKind(p);
  if (kind === "member") {
    const a = await currentAnswer(db, impact, p.id);
    if (!a || a.kind !== "member") return refuse(`${p.name} has not answered yet: wait for its answer, or verify without a partner`);
    if (a.answer !== "ours") return refuse(`${p.name} answered that this impact is not theirs`);
  }
  return { ok: true, kind };
}

export interface ClaimView {
  partnerId: string;
  slug: string | null;
  name: string;
  logoPath: string | null;
  feeBps: number;
  kind: ConfirmationKind;
  /** paused: takes no new impacts. stopped: its sales are stopped. */
  state: "active" | "paused" | "stopped" | "ended";
  stateSince: Date | null;
  self: "payout" | "member" | null;
  answer: { answer: PartnerAnswer; at: Date; by: string | null; reason: string | null } | null;
}

const stateOf = (p: Partner): ClaimView["state"] => (p.status === "ended" ? "ended" : !p.active || p.status === "suspended" ? "stopped" : p.status === "active" ? "active" : "paused");

/** The claim of one impact as validators and the creator read it. */
export async function claimView(db: DB, impact: ClaimedImpact, creator: string): Promise<ClaimView | null> {
  if (!impact.claimedPartnerId) return null;
  const [p] = await db.select().from(partners).where(eq(partners.id, impact.claimedPartnerId)).limit(1);
  if (!p) return null;
  const a = await currentAnswer(db, impact, p.id);
  return {
    partnerId: p.id,
    slug: p.public ? p.slug : null,
    name: p.name,
    logoPath: p.logoPath,
    feeBps: p.feeBps,
    kind: confirmationKind(p),
    state: stateOf(p),
    stateSince: p.endedAt,
    self: await creatorIsPartner(db, p, creator),
    answer: a ? { answer: a.answer === "ours" ? "ours" : "not_ours", at: a.createdAt, by: a.memberName, reason: a.reason } : null,
  };
}

/** Answers for many impacts at once (lists): the latest answer to each report as it stands. */
export async function answersFor(db: DB, impacts: ClaimedImpact[]): Promise<Map<string, Confirmation>> {
  const ids = impacts.filter((i) => i.claimedPartnerId).map((i) => i.id);
  if (!ids.length) return new Map();
  const rows = await db.select().from(partnerConfirmations).where(inArray(partnerConfirmations.submissionId, ids)).orderBy(desc(partnerConfirmations.createdAt));
  const out = new Map<string, Confirmation>();
  for (const i of impacts) {
    const a = rows.find((r) => r.submissionId === i.id && r.partnerId === i.claimedPartnerId && r.reportSignature === i.submitSignature);
    if (a) out.set(i.id, a);
  }
  return out;
}
