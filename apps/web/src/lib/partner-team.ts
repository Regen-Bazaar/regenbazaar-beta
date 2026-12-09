// The owner manages the team (partner programme 3.3, step 10): adds members and owners, removes members. Every change
// is signed with the owner's wallet. Only an admin removes an owner, so a stolen wallet cannot shut the others out.
import { and, eq, isNull } from "drizzle-orm";
import { isAddress, recoverMessageAddress, zeroAddress } from "viem";
import { actionLog, partnerMembers } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { fields, memberOf, NOT_FOUND, refuse, type PartnerResult } from "./partner-answer";
import { partnerState } from "./partner-public";
import { consumeNonce, normalizeWallet } from "./validator-auth";
import { isMemberRole, membersOf } from "./partner-members";
import { teamChangeText, type TeamChange } from "./partner-team-text";

export async function ownerTeam(db: DB, partnerId: string, wallet: string, raw: unknown): Promise<PartnerResult> {
  const who = await memberOf(db, partnerId, wallet);
  if (!who) return NOT_FOUND;
  const { me, partner } = who;
  if (me.role !== "owner") return refuse(403, "only an owner can change the team");
  const b = fields(raw);
  const state = partnerState(partner);
  if (state === null || state === "ended") return refuse(409, "the team cannot be changed now");
  const target = typeof b.wallet === "string" ? b.wallet.trim().toLowerCase() : "";
  if (!isAddress(target, { strict: false }) || target === zeroAddress) return refuse(422, "enter a full wallet address");
  const team = await membersOf(db, partner.id);

  let change: TeamChange;
  if (b.action === "add") {
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (name.length < 2 || name.length > 80) return refuse(422, "name must be 2 to 80 characters");
    if (!isMemberRole(b.role)) return refuse(422, "role must be owner or member");
    {
      const same = team.find((m) => m.wallet === target);
      if (same) return refuse(409, `${same.name} already uses this wallet here.`);
    }
    change = { action: "add", wallet: target, name, role: b.role };
  } else if (b.action === "remove") {
    const m = team.find((x) => x.wallet === target);
    if (!m) return refuse(404, "this wallet is not in the team");
    if (m.role === "owner") return refuse(403, "only Regen Bazaar removes an owner");
    change = { action: "remove", wallet: target, name: m.name };
  } else return refuse(422, "choose add or remove");

  if (typeof b.nonce !== "string" || !/^[0-9a-zA-Z]{8,64}$/.test(b.nonce) || typeof b.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(b.signature)) return refuse(401, "sign this with your wallet");
  const text = teamChangeText({ change, partner: partner.name, partnerId: partner.id, nonce: b.nonce });
  let signer = "";
  try {
    signer = await recoverMessageAddress({ message: text, signature: b.signature as `0x${string}` });
  } catch {
    // an unreadable signature is a wrong one
  }
  if (!signer || normalizeWallet(signer) !== normalizeWallet(wallet)) return refuse(401, "the signature does not match this change and your wallet; sign it again");
  if (!(await consumeNonce(b.nonce))) return refuse(401, "this signature was already used or has expired; sign it again");

  // The change and its log line are one transaction: both are saved or neither (notices are read from the log).
  const line = {
    actorWallet: me.wallet,
    actorName: me.name,
    action: change.action === "add" ? "partner_member_add" : "partner_member_remove",
    objectType: "partner",
    objectId: partner.id,
    ...(change.action === "add" ? { after: { wallet: change.wallet, name: change.name, role: change.role, byOwner: true } } : { before: { wallet: change.wallet, name: change.name, role: "member", byOwner: true } }),
    signed: { wallet: me.wallet, text, message: text, signature: b.signature as string },
  };
  if (change.action === "add") {
    // The unique index on active rows refuses a second row for the same wallet, also when two requests race.
    const added = await db.transaction(async (tx) => {
      const [a] = await tx.insert(partnerMembers).values({ partnerId: partner.id, wallet: change.wallet, name: change.name, role: change.role, addedBy: me.wallet }).onConflictDoNothing().returning({ id: partnerMembers.id });
      if (a) await tx.insert(actionLog).values(line);
      return a;
    });
    if (!added) return refuse(409, "This wallet is already on the team.");
  } else {
    const removed = await db.transaction(async (tx) => {
      const [r] = await tx
        .update(partnerMembers)
        .set({ removedAt: new Date() })
        .where(and(eq(partnerMembers.partnerId, partner.id), eq(partnerMembers.wallet, change.wallet), eq(partnerMembers.role, "member"), isNull(partnerMembers.removedAt)))
        .returning({ id: partnerMembers.id });
      if (r) await tx.insert(actionLog).values(line);
      return r;
    });
    if (!removed) return refuse(409, "this person is no longer a member");
  }
  return { status: 200, body: { ok: true } };
}
