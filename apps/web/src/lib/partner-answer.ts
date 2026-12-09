// What a partner's team does with impacts: answer a creator's claim (signed), and report a false record. Server only.
import { and, desc, eq } from "drizzle-orm";
import { recoverMessageAddress } from "viem";
import { moderate } from "@rb/pipeline";
import { actionLog, feedback, impactSubmissions, listings, organizations, partnerConfirmations, partners, reviewNotes } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { membersOf } from "./partner-members";
import { confirmationKind } from "./partner-claim";
import { answerText, REASON_MAX, type PartnerAnswer } from "./partner-claim-text";
import { consumeNonce, normalizeWallet } from "./validator-auth";
import { DEFAULT_NETWORK_KEY, getNetwork, networkByChainId } from "./networks";
import { stripAddresses } from "./feedback";
import { isUuid } from "./uuid";

export type PartnerResult = { status: number; body: Record<string, unknown> };
export const NOT_FOUND: PartnerResult = { status: 404, body: { error: "not found" } };
export const refuse = (status: number, error: string): PartnerResult => ({ status, body: { error } });
export const fields = (raw: unknown) => (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
const oneLine = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** The partner and this wallet's own row in its team, or null: one answer for "no such partner" and "not yours". */
export async function memberOf(db: DB, partnerId: string, wallet: string) {
  if (!isUuid(partnerId)) return null;
  const me = (await membersOf(db, partnerId)).find((m) => m.wallet === wallet.toLowerCase());
  if (!me) return null;
  const [partner] = await db.select().from(partners).where(eq(partners.id, partnerId)).limit(1);
  return partner ? { me, partner } : null;
}

export async function answerImpact(db: DB, partnerId: string, wallet: string, raw: unknown): Promise<PartnerResult> {
  const who = await memberOf(db, partnerId, wallet);
  if (!who) return NOT_FOUND;
  const { me, partner } = who;
  const b = fields(raw);
  const answer = b.answer === "ours" || b.answer === "not_ours" ? (b.answer as PartnerAnswer) : null;
  const reason = answer === "not_ours" ? oneLine(b.reason) : "";
  if (!answer) return refuse(422, "answer yes or no");
  if (answer === "not_ours" && !reason) return refuse(422, "say why it is not yours");
  if (reason.length > REASON_MAX) return refuse(422, `keep the reason under ${REASON_MAX} characters`);
  if (typeof b.submissionId !== "string" || !isUuid(b.submissionId)) return NOT_FOUND;
  if (typeof b.nonce !== "string" || !/^[0-9a-zA-Z]{8,64}$/.test(b.nonce) || typeof b.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(b.signature)) {
    return refuse(401, "sign your answer with your wallet");
  }
  const [row] = await db
    .select({ s: impactSubmissions, creator: organizations.walletAddress })
    .from(impactSubmissions)
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .where(and(eq(impactSubmissions.id, b.submissionId), eq(impactSubmissions.claimedPartnerId, partner.id)))
    .limit(1);
  if (!row) return NOT_FOUND; // not an impact that names this partner
  if (confirmationKind(partner) !== "member") return refuse(409, "your own record answers for these impacts");
  // The creator and the validator read the reason.
  if (reason && !(await moderate(reason)).allowed) return refuse(422, "this reason could not be accepted");
  if (!partner.active || (partner.status !== "active" && partner.status !== "closed")) return refuse(409, "answers are closed while the partnership is stopped or ended");
  if (row.s.status !== "pending_verification") return refuse(409, "this impact is already decided; the answer cannot change");

  const text = answerText({ answer, partner: partner.name, title: row.s.title, reason, submissionId: row.s.id, creator: row.creator, nonce: b.nonce });
  let signer = "";
  try {
    signer = await recoverMessageAddress({ message: text, signature: b.signature as `0x${string}` });
  } catch {
    // an unreadable signature is a wrong one
  }
  if (!signer || normalizeWallet(signer) !== normalizeWallet(wallet)) return refuse(401, "the signature does not match this answer and your wallet; sign it again");
  if (!(await consumeNonce(b.nonce))) return refuse(401, "this signature was already used or has expired; sign it again");

  const done = await db.transaction(async (tx) => {
    // Only while it still waits for a decision, on the same text the member read.
    const [still] = await tx
      .select({ status: impactSubmissions.status, sig: impactSubmissions.submitSignature, claimed: impactSubmissions.claimedPartnerId })
      .from(impactSubmissions)
      .where(eq(impactSubmissions.id, row.s.id))
      .for("update");
    if (!still || still.status !== "pending_verification" || still.sig !== row.s.submitSignature || still.claimed !== partner.id) return false;
    await tx.insert(partnerConfirmations).values({
      submissionId: row.s.id,
      partnerId: partner.id,
      kind: "member",
      answer,
      memberWallet: me.wallet,
      memberName: me.name,
      reason: reason || null,
      signedText: text,
      signature: b.signature as string,
      reportSignature: row.s.submitSignature,
    });
    await tx.insert(actionLog).values({ actorWallet: me.wallet, actorName: me.name, action: "partner_confirm_impact", objectType: "impact", objectId: row.s.id, after: { partnerId: partner.id, answer, reason: reason || null } });
    return true;
  });
  return done ? { status: 200, body: { ok: true, answer } } : refuse(409, "the impact changed while you were signing; read it again");
}

const NOTE_MAX = 1000;

export async function reportFalseRecord(db: DB, partnerId: string, wallet: string, raw: unknown): Promise<PartnerResult> {
  const who = await memberOf(db, partnerId, wallet);
  if (!who) return NOT_FOUND;
  const { me, partner } = who;
  const b = fields(raw);
  const text = oneLine(b.text);
  if (typeof b.submissionId !== "string" || !isUuid(b.submissionId)) return refuse(422, "choose the impact");
  if (text.length < 5) return refuse(422, "say what is wrong");
  if (text.length > NOTE_MAX) return refuse(422, `keep it under ${NOTE_MAX} characters`);
  const [row] = await db
    .select({ title: impactSubmissions.title, id: impactSubmissions.id, chainId: listings.chainId })
    .from(listings)
    .innerJoin(impactSubmissions, eq(listings.submissionId, impactSubmissions.id))
    .where(and(eq(listings.submissionId, b.submissionId), eq(listings.partnerId, partner.id)))
    .orderBy(desc(listings.createdAt))
    .limit(1);
  if (!row) return NOT_FOUND;
  if (!(await moderate(text)).allowed) return refuse(422, "this text could not be accepted");
  const network = (networkByChainId(row.chainId) ?? getNetwork(DEFAULT_NETWORK_KEY)).key;
  await db.transaction(async (tx) => {
    const [n] = await tx
      .insert(reviewNotes)
      .values({ submissionId: row.id, authorName: `${me.name}, ${partner.name}`, authorWallet: me.wallet, body: `False record, says ${partner.name}: ${text}` })
      .returning({ id: reviewNotes.id });
    // The team reads partner messages where it reads other messages; the impact stays as it is.
    await tx.insert(feedback).values({ topic: "other", text: stripAddresses(`${partner.name} says a record is false, “${row.title}”: ${text}`), page: `/verify/${row.id}`, network });
    await tx.insert(actionLog).values({ actorWallet: me.wallet, actorName: me.name, action: "add_note", objectType: "impact", objectId: row.id, after: { noteId: n.id, partnerId: partner.id, characters: text.length } });
  });
  return { status: 200, body: { ok: true } };
}
