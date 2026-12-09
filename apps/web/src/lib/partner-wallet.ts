// Changing a partner's payout wallet (partner programme 3.3, step 9). Server only.
// The owner signs the request and the new wallet proves control as at acceptance (same wallet / another wallet signs /
// a Safe the owner belongs to). An admin other than the owner confirms. The change starts 48 hours after the ask.
// Starting it writes partners.payout_address ("all networks") or stands as the row for one network; only impacts
// approved after it use it: listings.partner_payout, and the wallet written into the attestation, never change.
import { and, asc, desc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { isAddress, recoverMessageAddress, zeroAddress } from "viem";
import { actionLog, listings, partnerRequests, partnerWallets, partners, type PartnerAcceptance } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { checkSigned } from "./creator-auth";
import { consumeNonce, normalizeWallet } from "./validator-auth";
import { enabledNetworks, networkByChainId, type Network } from "./networks";
import { checkSafe, safeRefusal, saleNetworks } from "./partner-safe";
import { walletStatement } from "./partner-terms";
import { NETWORK_ALL, WALLET_CHANGE_HOURS, stopAskText, walletChangeStatement } from "./partner-wallet-text";
import { fields, memberOf, NOT_FOUND, refuse, type PartnerResult } from "./partner-answer";
import { partnerState } from "./partner-public";
import { partnerWalletSet } from "./partner-wallet-set";

/** A log line written inside the transaction of the change it reports (notices are read from the log). */
type InTx = (tx: Pick<DB, "insert">) => Promise<void>;
export { partnerWalletSet };

const HOUR = 3_600_000;
type Row = typeof partnerWallets.$inferSelect;

/** Starts every confirmed change whose time has come. Cheap; called wherever a wallet is read for a decision. */
export async function settleWallets(db: DB, partnerId: string, now = new Date()): Promise<void> {
  const due = await db.select({ id: partnerWallets.id }).from(partnerWallets).where(and(eq(partnerWallets.partnerId, partnerId), eq(partnerWallets.status, "confirmed"), lte(partnerWallets.validFrom, now))).limit(1);
  if (!due.length) return;
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(partners).where(eq(partners.id, partnerId)).for("update").limit(1);
    if (!p) return;
    const rows = await tx.select().from(partnerWallets).where(and(eq(partnerWallets.partnerId, partnerId), eq(partnerWallets.status, "confirmed"), lte(partnerWallets.validFrom, now))).orderBy(asc(partnerWallets.validFrom));
    let current = p.payoutAddress.toLowerCase();
    for (const r of rows) {
      const [applied] = await tx.select().from(partnerWallets).where(and(eq(partnerWallets.partnerId, partnerId), eq(partnerWallets.network, r.network), eq(partnerWallets.status, "applied"))).limit(1);
      const previous = r.network === NETWORK_ALL ? current : (applied?.address ?? current);
      if (applied) await tx.update(partnerWallets).set({ status: "replaced", replacedAt: r.validFrom }).where(eq(partnerWallets.id, applied.id));
      await tx.update(partnerWallets).set({ status: "applied", appliedAt: now, previousAddress: previous }).where(eq(partnerWallets.id, r.id));
      if (r.network === NETWORK_ALL) {
        await tx.update(partners).set({ payoutAddress: r.address }).where(eq(partners.id, partnerId));
        current = r.address;
      }
    }
  });
}

/** The wallet a new impact on this network is approved with. */
export async function payoutFor(db: DB, partnerId: string, chainId: number): Promise<string | null> {
  await settleWallets(db, partnerId);
  const key = networkByChainId(chainId)?.key;
  if (key) {
    const [own] = await db.select({ address: partnerWallets.address }).from(partnerWallets).where(and(eq(partnerWallets.partnerId, partnerId), eq(partnerWallets.network, key), eq(partnerWallets.status, "applied"))).limit(1);
    if (own) return own.address;
  }
  const [p] = await db.select({ payoutAddress: partners.payoutAddress }).from(partners).where(eq(partners.id, partnerId)).limit(1);
  return p?.payoutAddress ?? null;
}

const networkOk = (n: unknown): n is string => n === NETWORK_ALL || (typeof n === "string" && enabledNetworks().some((x) => x.key === n));
const networksOf = async (db: DB, partnerId: string, network: string): Promise<Network[]> => (network === NETWORK_ALL ? saleNetworks(db, partnerId) : enabledNetworks().filter((n) => n.key === network));

type Signed = { message: string; signature: string };
const signedPart = (v: unknown): Signed | null => {
  const s = v as Partial<Signed> | null;
  return s && typeof s.message === "string" && typeof s.signature === "string" && s.message.length <= 1500 && /^0x[0-9a-fA-F]{130}$/.test(s.signature) ? { message: s.message, signature: s.signature } : null;
};

/** The wallet now in force on a network, for the statement the owner signs. */
async function inForce(db: DB, partnerId: string, network: string, fallback: string): Promise<string> {
  if (network === NETWORK_ALL) return fallback.toLowerCase();
  const [own] = await db.select({ address: partnerWallets.address }).from(partnerWallets).where(and(eq(partnerWallets.partnerId, partnerId), eq(partnerWallets.network, network), eq(partnerWallets.status, "applied"))).limit(1);
  return (own?.address ?? fallback).toLowerCase();
}

/** An owner asks to change the payout wallet. */
export async function requestChange(db: DB, partnerId: string, wallet: string, raw: unknown): Promise<PartnerResult> {
  const who = await memberOf(db, partnerId, wallet);
  if (!who) return NOT_FOUND;
  const { me, partner } = who;
  if (me.role !== "owner") return refuse(403, "only an owner can change the payout wallet");
  const b = fields(raw);
  if (partnerState(partner) === null) return refuse(409, "this partner has not been activated yet");
  await settleWallets(db, partner.id);
  const [fresh] = await db.select().from(partners).where(eq(partners.id, partner.id)).limit(1);
  const network = b.network === undefined ? NETWORK_ALL : b.network;
  if (!networkOk(network)) return refuse(422, "choose where the wallet applies");
  if (b.walletKind !== "same" && b.walletKind !== "other" && b.walletKind !== "safe") return refuse(422, "choose where your share goes");
  const kind = b.walletKind;
  const payout = kind === "same" ? wallet : typeof b.payoutAddress === "string" ? b.payoutAddress.trim().toLowerCase() : "";
  if (!isAddress(payout, { strict: false }) || payout === zeroAddress) return refuse(422, "enter a full wallet address");
  if (kind !== "same" && payout === wallet) return refuse(422, "that is the wallet you signed in with. Choose it above.");
  const from = await inForce(db, partner.id, network, fresh.payoutAddress);
  if (payout === from) return refuse(422, "this is already the payout wallet");
  const signed = signedPart(b.signed);
  if (!signed) return refuse(401, "sign the change in your wallet");
  const now = new Date();
  const statement = walletChangeStatement({ partnerId: partner.id, from, to: payout, network });
  const main = await checkSigned(signed.message, signed.signature, { statement }, now);
  if (!main.ok || main.wallet !== wallet) return refuse(401, "the signature does not match this change and your wallet. Sign again.");
  let proof: { signed: Signed; nonce: string } | null = null;
  if (kind === "other") {
    const p = signedPart(b.walletProof);
    if (!p) return refuse(401, "the new wallet has not signed that it is yours");
    const checked = await checkSigned(p.message, p.signature, { statement: walletStatement(partner.id) }, now);
    if (!checked.ok || checked.wallet !== payout) return refuse(401, "the new wallet's signature is not valid. Sign with that wallet again.");
    proof = { signed: p, nonce: checked.nonce };
  }
  if (kind === "safe") {
    const check = await checkSafe(payout, wallet, await networksOf(db, partner.id, network));
    if (!check.ok) return refuse(check.reason === "unanswered" ? 503 : 422, safeRefusal(check, wallet));
  }
  if (!(await consumeNonce(main.nonce)) || (proof && !(await consumeNonce(proof.nonce)))) return refuse(401, "a signature was already used or has expired. Sign again.");

  // The unique index on open requests refuses a second one for the same network, also when two owners ask at once.
  // The log line is written in the same transaction as the request: both happen or neither (notices read the log).
  const row = await db.transaction(async (tx) => {
    const [made] = await tx
      .insert(partnerWallets)
      .values({ partnerId: partner.id, network, address: payout, kind, askedBy: me.wallet, askedByName: me.name, signed: { statement, ...signed }, walletProof: proof?.signed ?? null })
      .onConflictDoNothing()
      .returning();
    if (!made) return null;
    await tx.insert(actionLog).values({ actorWallet: me.wallet, actorName: me.name, action: "partner_wallet_request", objectType: "partner", objectId: partner.id, before: { payoutAddress: from }, after: { payoutAddress: payout, network, walletKind: kind, requestId: made.id }, signed: { wallet: me.wallet, text: statement, ...signed } });
    return made;
  });
  if (!row) return refuse(409, "a change of the payout wallet is already waiting");
  return { status: 200, body: { ok: true } };
}

/** An owner takes the change back while it waits or after it was confirmed, but before it started. */
export async function cancelChange(db: DB, partnerId: string, wallet: string, raw: unknown): Promise<PartnerResult> {
  const who = await memberOf(db, partnerId, wallet);
  if (!who) return NOT_FOUND;
  const { me, partner } = who;
  if (me.role !== "owner") return refuse(403, "only an owner can cancel the change");
  const id = fields(raw).requestId;
  if (typeof id !== "string") return refuse(422, "choose the change");
  await settleWallets(db, partner.id);
  const row = await db.transaction(async (tx) => {
    const [closed] = await tx
      .update(partnerWallets)
      .set({ status: "cancelled", closedBy: me.wallet, closedByName: me.name, closedAt: new Date() })
      .where(and(eq(partnerWallets.id, id), eq(partnerWallets.partnerId, partner.id), inArray(partnerWallets.status, ["pending", "confirmed"])))
      .returning({ id: partnerWallets.id, address: partnerWallets.address });
    if (!closed) return null;
    await tx.insert(actionLog).values({ actorWallet: me.wallet, actorName: me.name, action: "partner_wallet_cancel", objectType: "partner", objectId: partner.id, after: { requestId: closed.id, payoutAddress: closed.address } });
    return closed;
  });
  if (!row) return refuse(409, "this change has already started or was closed");
  return { status: 200, body: { ok: true } };
}

/** The impacts that pay this wallet (the one written into them). */
export async function impactsPaying(db: DB, partnerId: string, address: string): Promise<number> {
  const rows = await db.select({ pay: listings.partnerPayout }).from(listings).where(and(eq(listings.partnerId, partnerId), isNull(listings.withdrawnAt)));
  return rows.filter((r) => (r.pay ?? "").toLowerCase() === address.toLowerCase()).length;
}

/** The owner asks an admin to stop the sales of the impacts that pay a lost wallet (their choice; the default is to leave them on sale). */
export async function askStop(db: DB, partnerId: string, wallet: string, raw: unknown): Promise<PartnerResult> {
  const who = await memberOf(db, partnerId, wallet);
  if (!who) return NOT_FOUND;
  const { me, partner } = who;
  if (me.role !== "owner") return refuse(403, "only an owner can ask this");
  const b = fields(raw);
  if (typeof b.nonce !== "string" || !/^[0-9a-zA-Z]{8,64}$/.test(b.nonce) || typeof b.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(b.signature)) return refuse(401, "sign this with your wallet");
  const state = partnerState(partner);
  if (state !== "active" && state !== "closed") return refuse(409, state === "suspended" ? "its sales are already stopped" : "this cannot be asked now");
  await settleWallets(db, partner.id);
  const [fresh] = await db.select().from(partners).where(eq(partners.id, partner.id)).limit(1);
  // The lost wallet: the one in force or one the partner has replaced; the impacts that pay it are the ones to stop.
  const lost = typeof b.lostWallet === "string" ? b.lostWallet.trim().toLowerCase() : fresh.payoutAddress.toLowerCase();
  if (!(await partnerWalletSet(db, partner.id)).has(lost)) return refuse(422, "this is not one of your wallets");
  const impacts = await impactsPaying(db, partner.id, lost);
  if (impacts === 0) return refuse(409, "no impact pays this wallet");
  const text = stopAskText({ partner: partner.name, partnerId: partner.id, wallet: lost, impacts, nonce: b.nonce });
  let signer = "";
  try {
    signer = await recoverMessageAddress({ message: text, signature: b.signature as `0x${string}` });
  } catch {
    // an unreadable signature is a wrong one
  }
  if (!signer || normalizeWallet(signer) !== normalizeWallet(wallet)) return refuse(401, "the signature does not match this request and your wallet; sign it again");
  if (!(await consumeNonce(b.nonce))) return refuse(401, "this signature was already used or has expired; sign it again");
  const made = await db.transaction(async (tx) => {
    const [row] = await tx.insert(partnerRequests).values({ partnerId: partner.id, kind: "stop", askedBy: me.wallet, askedByName: me.name, reason: `The wallet ${lost} is lost.`, signedText: text, signature: b.signature as string }).onConflictDoNothing().returning({ id: partnerRequests.id });
    if (!row) return null;
    await tx.insert(actionLog).values({ actorWallet: me.wallet, actorName: me.name, action: "partner_stop_ask", objectType: "partner", objectId: partner.id, after: { impacts, payoutAddress: lost }, signed: { wallet: me.wallet, text, message: text, signature: b.signature as string } });
    return row;
  });
  if (!made) return refuse(409, "this is already asked for");
  return { status: 200, body: { ok: true } };
}

// ---- what the cabinet and the admin list read ------------------------------------------------------------------------

export interface WalletChange {
  id: string;
  network: string;
  address: string;
  kind: "same" | "other" | "safe";
  askedBy: string;
  askedByWallet: string;
  askedAt: string;
  confirmedBy: string | null;
  confirmedAt: string | null;
  startsAt: string; // the day the change starts: confirmed => valid from, else the earliest it could
  proven: boolean; // the new wallet signed that it is the partner's (another wallet) or is a Safe the asker belongs to
}
export interface WalletView {
  current: string;
  keeping: number; // impacts that go on paying the current wallet after a change
  currentSince: { kind: "safe" | "other" | "same"; at: string } | null; // the change that put the current wallet in force
  pending: WalletChange[];
  history: { address: string; to: string; network: string; impacts: number }[]; // wallets that were replaced, newest first
  closed: { status: "declined" | "cancelled"; by: string | null; at: string; reason: string | null; address: string } | null; // the latest, while nothing newer started
  stopAsk: { by: string; at: string } | null;
}

const change = (r: Row): WalletChange => ({
  id: r.id,
  network: r.network,
  address: r.address,
  kind: r.kind === "safe" ? "safe" : r.kind === "other" ? "other" : "same",
  askedBy: r.askedByName,
  askedByWallet: r.askedBy,
  askedAt: r.createdAt.toISOString(),
  confirmedBy: r.confirmedByName,
  confirmedAt: r.confirmedAt?.toISOString() ?? null,
  startsAt: (r.validFrom ?? new Date(r.createdAt.getTime() + WALLET_CHANGE_HOURS * HOUR)).toISOString(),
  proven: r.kind !== "same",
});

export async function walletView(db: DB, partnerId: string): Promise<WalletView | null> {
  await settleWallets(db, partnerId);
  const [p] = await db.select().from(partners).where(eq(partners.id, partnerId)).limit(1);
  if (!p) return null;
  const rows = await db.select().from(partnerWallets).where(eq(partnerWallets.partnerId, partnerId)).orderBy(desc(partnerWallets.createdAt));
  const [ask] = await db.select().from(partnerRequests).where(and(eq(partnerRequests.partnerId, partnerId), eq(partnerRequests.kind, "stop"), eq(partnerRequests.status, "open"))).limit(1);
  const lastApplied = rows.filter((r) => r.status === "applied" || r.status === "replaced").sort((a, b) => (b.appliedAt?.getTime() ?? 0) - (a.appliedAt?.getTime() ?? 0))[0];
  const lastGlobal = rows.filter((r) => r.network === NETWORK_ALL && (r.status === "applied" || r.status === "replaced")).sort((a, b) => (b.appliedAt?.getTime() ?? 0) - (a.appliedAt?.getTime() ?? 0))[0]; // only a change for every network moves the record wallet
  const latestClosed = rows.find((r) => r.status === "declined" || r.status === "cancelled");
  const history: WalletView["history"] = [];
  for (const r of rows.filter((x) => x.previousAddress && (x.status === "applied" || x.status === "replaced"))) {
    history.push({ address: r.previousAddress as string, to: (r.validFrom ?? r.appliedAt ?? r.createdAt).toISOString(), network: r.network, impacts: await impactsPaying(db, partnerId, r.previousAddress as string) });
  }
  return {
    current: p.payoutAddress,
    keeping: await impactsPaying(db, partnerId, p.payoutAddress),
    currentSince: lastGlobal ? { kind: lastGlobal.kind === "safe" ? "safe" : lastGlobal.kind === "other" ? "other" : "same", at: (lastGlobal.validFrom ?? lastGlobal.appliedAt ?? lastGlobal.createdAt).toISOString() } : null,
    pending: rows.filter((r) => r.status === "pending" || r.status === "confirmed").map(change),
    history,
    closed:
      latestClosed && (!lastApplied || (latestClosed.closedAt ?? latestClosed.createdAt) > (lastApplied.appliedAt ?? lastApplied.createdAt)) && !rows.some((r) => r.status === "pending" || r.status === "confirmed")
        ? { status: latestClosed.status as "declined" | "cancelled", by: latestClosed.closedByName, at: (latestClosed.closedAt ?? latestClosed.createdAt).toISOString(), reason: latestClosed.closedReason, address: latestClosed.address }
        : null,
    stopAsk: ask ? { by: ask.askedByName, at: ask.createdAt.toISOString() } : null,
  };
}

// ---- the admin's answer ----------------------------------------------------------------------------------------------

/** An admin other than the asker confirms; the change starts 48 hours after the ask, or at once if that time has passed. */
export async function confirmChange(db: DB, partnerId: string, requestId: string, admin: { wallet: string | null; name: string | null }, record?: InTx): Promise<PartnerResult> {
  const [r] = await db.select().from(partnerWallets).where(and(eq(partnerWallets.id, requestId), eq(partnerWallets.partnerId, partnerId))).limit(1);
  if (!r) return NOT_FOUND;
  if (r.status !== "pending") return refuse(409, "this change was already answered");
  if (admin.wallet && normalizeWallet(admin.wallet) === normalizeWallet(r.askedBy)) return refuse(403, "you asked for this change with your own wallet: another admin confirms it");
  if (r.kind === "safe") {
    const check = await checkSafe(r.address, r.askedBy, await networksOf(db, partnerId, r.network));
    if (!check.ok) return refuse(check.reason === "unanswered" ? 503 : 422, safeRefusal(check, r.askedBy));
  }
  const now = new Date();
  const validFrom = new Date(Math.max(now.getTime(), r.createdAt.getTime() + WALLET_CHANGE_HOURS * HOUR));
  const done = await db.transaction(async (tx) => {
    const [d] = await tx
      .update(partnerWallets)
      .set({ status: "confirmed", confirmedBy: admin.wallet, confirmedByName: admin.name, confirmedAt: now, validFrom })
      .where(and(eq(partnerWallets.id, r.id), eq(partnerWallets.status, "pending")))
      .returning({ id: partnerWallets.id });
    if (d && record) await record(tx); // the log line is part of the confirmation: both are saved or neither
    return d;
  });
  if (!done) return refuse(409, "this change was already answered");
  await settleWallets(db, partnerId);
  return { status: 200, body: { ok: true, startsAt: validFrom.toISOString() } };
}

export async function declineChange(db: DB, partnerId: string, requestId: string, admin: { wallet: string | null; name: string | null }, reason: string, record?: InTx): Promise<PartnerResult> {
  await settleWallets(db, partnerId);
  const done = await db.transaction(async (tx) => {
    const [d] = await tx
      .update(partnerWallets)
      .set({ status: "declined", closedBy: admin.wallet, closedByName: admin.name, closedAt: new Date(), closedReason: reason })
      .where(and(eq(partnerWallets.id, requestId), eq(partnerWallets.partnerId, partnerId), or(eq(partnerWallets.status, "pending"), eq(partnerWallets.status, "confirmed"))))
      .returning({ id: partnerWallets.id });
    if (d && record) await record(tx);
    return d;
  });
  return done ? { status: 200, body: { ok: true } } : refuse(409, "this change has already started or was closed");
}
