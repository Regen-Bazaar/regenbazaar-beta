// What a partner's owners do about the state of their partnership (step 8): pause new impacts (done at once, signed by
// the owner's wallet), ask for the end (signed; an admin ends it), take that ask back. Resuming a pause is an admin's.
import { and, eq } from "drizzle-orm";
import { recoverMessageAddress } from "viem";
import { actionLog, partnerRequests, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { cleanReason, applyMove, moveError } from "./partner-state";
import { ownerMoveText, type OwnerMove } from "./partner-state-text";
import { fields, memberOf, NOT_FOUND, refuse, type PartnerResult } from "./partner-answer";
import { consumeNonce, normalizeWallet } from "./validator-auth";

// The action has been done; a failing log write is reported on stderr and never turns a done action into an error.
async function log(db: DB, line: typeof actionLog.$inferInsert) {
  try {
    await db.insert(actionLog).values(line);
  } catch (err) {
    console.error("action_log write failed", line.action, err instanceof Error ? err.message : err);
  }
}

export async function ownerMove(db: DB, partnerId: string, wallet: string, raw: unknown): Promise<PartnerResult> {
  const who = await memberOf(db, partnerId, wallet);
  if (!who) return NOT_FOUND;
  const { me, partner } = who;
  const b = fields(raw);
  const action = b.action === "pause" || b.action === "end" || b.action === "cancel_end" ? b.action : null;
  if (!action) return refuse(422, "choose pause or end");
  if (me.role !== "owner") return refuse(403, "only an owner can do this");

  if (action === "cancel_end") {
    const [row] = await db
      .update(partnerRequests)
      .set({ status: "cancelled", decidedBy: me.wallet, decidedAt: new Date() })
      .where(and(eq(partnerRequests.partnerId, partner.id), eq(partnerRequests.kind, "end"), eq(partnerRequests.status, "open")))
      .returning({ id: partnerRequests.id });
    if (!row) return refuse(409, "there is no open request to take back");
    await log(db, { actorWallet: me.wallet, actorName: me.name, action: "partner_end_cancel", objectType: "partner", objectId: partner.id });
    return { status: 200, body: { ok: true } };
  }

  const move: OwnerMove = action;
  const reason = move === "end" ? await cleanReason(b.reason, false) : ({ ok: true, reason: null } as const);
  if (!reason.ok) return refuse(422, reason.error);
  if (typeof b.nonce !== "string" || !/^[0-9a-zA-Z]{8,64}$/.test(b.nonce) || typeof b.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(b.signature)) {
    return refuse(401, "sign this with your wallet");
  }
  const bad = moveError(partner, move === "pause" ? "close" : "end");
  if (bad) return refuse(409, bad);

  const text = ownerMoveText({ move, partner: partner.name, partnerId: partner.id, reason: reason.reason ?? "", nonce: b.nonce });
  let signer = "";
  try {
    signer = await recoverMessageAddress({ message: text, signature: b.signature as `0x${string}` });
  } catch {
    // an unreadable signature is a wrong one
  }
  if (!signer || normalizeWallet(signer) !== normalizeWallet(wallet)) return refuse(401, "the signature does not match this request and your wallet; sign it again");
  if (!(await consumeNonce(b.nonce))) return refuse(401, "this signature was already used or has expired; sign it again");
  const signed = { wallet: me.wallet, text, message: text, signature: b.signature as string };

  if (move === "pause") {
    const done = await applyMove(db, partner.id, "close", { wallet: me.wallet, name: me.name, source: "partner" }, null);
    if (!done.ok) return refuse(done.status, done.error);
    await log(db, { actorWallet: me.wallet, actorName: me.name, action: "partner_close", objectType: "partner", objectId: partner.id, before: { status: done.before }, after: { status: done.after }, signed });
    return { status: 200, body: { ok: true } };
  }

  // The partner row is locked while the state is read again: an ask cannot be filed after the partnership ended. The
  // unique index on open requests refuses a second one, also when two owners ask at the same moment.
  const asked = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(partners).where(eq(partners.id, partner.id)).for("update").limit(1);
    const now = row ? moveError(row, "end") : "not found";
    if (now) return { error: now };
    const [made] = await tx
      .insert(partnerRequests)
      .values({ partnerId: partner.id, kind: "end", askedBy: me.wallet, askedByName: me.name, reason: reason.reason, signedText: text, signature: b.signature as string })
      .onConflictDoNothing()
      .returning({ id: partnerRequests.id });
    return made ? { error: null } : { error: "the end is already asked for" };
  });
  if (asked.error) return refuse(409, asked.error);
  await log(db, { actorWallet: me.wallet, actorName: me.name, action: "partner_end_ask", objectType: "partner", objectId: partner.id, note: reason.reason, signed });
  return { status: 200, body: { ok: true } };
}
