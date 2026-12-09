// A team member's email address (partner-notifications 3). One address per wallet, confirmed by its owner through a link
// that works once for 24 hours (only its fingerprint is stored). Only the owner reads the address; admin routes get a
// yes or no. Nothing here changes any partner state.
import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { memberEmails, notificationOutbox, partnerMembers } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { hashToken } from "./validator-auth";
import { noticeEmailChange } from "./notify";

const LINK_HOURS = 24;
const RESEND_SECONDS = 60;
export const SWITCHES = ["claims", "profile", "impacts"] as const;
export type SwitchName = (typeof SWITCHES)[number];

/** One plain spelling of an address: ASCII only, one @, a dotted domain, nothing that could ride into a header. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v.length < 6 || v.length > 254) return null;
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(v)) return null;
  if (v.includes("..") || v.startsWith(".") || v.split("@")[0].endsWith(".")) return null;
  return v;
}

export interface OwnEmail {
  address: string | null; // confirmed
  pending: string | null; // given, waits for its link
  failing: boolean; // the mail server refused this address three times
  linkEndsAt: string | null;
  switches: Record<SwitchName, boolean>;
}

const DEFAULTS: OwnEmail["switches"] = { claims: true, profile: true, impacts: true };

/** What a person reads about their own address. Never call this for another person's wallet. */
export async function ownEmail(db: DB, wallet: string): Promise<OwnEmail> {
  const [r] = await db.select().from(memberEmails).where(eq(memberEmails.wallet, wallet.toLowerCase())).limit(1);
  if (!r) return { address: null, pending: null, failing: false, linkEndsAt: null, switches: { ...DEFAULTS } };
  const live = r.pendingExpiresAt && r.pendingExpiresAt > new Date();
  return {
    address: r.address,
    pending: live ? r.pendingAddress : null,
    failing: r.failingAt !== null,
    linkEndsAt: live ? r.pendingExpiresAt!.toISOString() : null,
    switches: { claims: r.notifyClaims, profile: r.notifyProfile, impacts: r.notifyImpacts },
  };
}

/** For admins and for the sender's checks: whether a wallet has a confirmed address. The address never leaves here. */
export async function confirmedWallets(db: DB, wallets: string[]): Promise<Set<string>> {
  if (wallets.length === 0) return new Set();
  const rows = await db
    .select({ wallet: memberEmails.wallet })
    .from(memberEmails)
    .where(and(inArray(memberEmails.wallet, wallets.map((w) => w.toLowerCase())), sql`${memberEmails.address} is not null`));
  return new Set(rows.map((r) => r.wallet));
}

export type Reply = { status: number; body: Record<string, unknown> };

/** Gives (or changes) the address: stores it as waiting and sends the link. The old confirmed address keeps working until the new one is confirmed. */
export async function giveAddress(db: DB, wallet: string, raw: unknown): Promise<Reply> {
  const address = normalizeEmail(raw);
  if (!address) return { status: 422, body: { error: "Give an address like name@example.com." } };
  wallet = wallet.toLowerCase();
  const [row] = await db.select().from(memberEmails).where(eq(memberEmails.wallet, wallet)).limit(1);
  if (row && row.address === address && !row.pendingAddress) return { status: 200, body: { ok: true, mail: "confirmed" } };
  if (row?.pendingSentAt && row.pendingAddress === address && Date.now() - row.pendingSentAt.getTime() < RESEND_SECONDS * 1000) {
    return { status: 429, body: { error: "A link was sent a moment ago. Wait a minute before asking again." } };
  }
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + LINK_HOURS * 3600_000);
  // The page does not send mail. The link is a row in the outbox, written with the address, in one transaction; the sender
  // (the recorder container) builds and sends the message. An older link that has not gone out yet is replaced.
  await db.transaction(async (tx) => {
    // A change of an address that already works tells the person (at the old address) and the other owners.
    if (row?.address) await noticeEmailChange(tx as unknown as DB, wallet);
    await tx
      .insert(memberEmails)
      .values({ wallet, pendingAddress: address, pendingHash: hashToken(token), pendingExpiresAt: expires, pendingSentAt: new Date() })
      .onConflictDoUpdate({ target: memberEmails.wallet, set: { pendingAddress: address, pendingHash: hashToken(token), pendingExpiresAt: expires, pendingSentAt: new Date(), updatedAt: new Date() } });
    await tx.delete(notificationOutbox).where(and(eq(notificationOutbox.recipientWallet, wallet), eq(notificationOutbox.kind, "email_confirm"), eq(notificationOutbox.state, "waiting")));
    await tx.insert(notificationOutbox).values({ kind: "email_confirm", recipientWallet: wallet, payload: { token }, nextTryAt: new Date() });
  });
  return { status: 200, body: { ok: true, mail: "queued", pending: address, linkEndsAt: expires.toISOString() } };
}

/** The link's button: the signed-in wallet confirms its waiting address. One use, 24 hours. */
export async function confirmAddress(db: DB, wallet: string, token: unknown): Promise<Reply> {
  const bad: Reply = { status: 400, body: { error: "This link has ended or was already used. Ask for a new one in the cabinet." } };
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return bad;
  const now = new Date();
  const done = await db
    .update(memberEmails)
    .set({ address: sql`${memberEmails.pendingAddress}`, confirmedAt: now, pendingAddress: null, pendingHash: null, pendingExpiresAt: null, pendingSentAt: null, hardBounces: 0, failingAt: null, updatedAt: now })
    .where(and(eq(memberEmails.wallet, wallet.toLowerCase()), eq(memberEmails.pendingHash, hashToken(token)), sql`${memberEmails.pendingExpiresAt} > ${now}`))
    .returning({ id: memberEmails.id });
  return done.length ? { status: 200, body: { ok: true } } : bad;
}

/** One button: the row is deleted, address and switches with it. */
export async function removeAddress(db: DB, wallet: string): Promise<Reply> {
  await db.delete(memberEmails).where(eq(memberEmails.wallet, wallet.toLowerCase()));
  return { status: 200, body: { ok: true } };
}

export async function setSwitches(db: DB, wallet: string, input: unknown): Promise<Reply> {
  const b = (input ?? {}) as Record<string, unknown>;
  if (SWITCHES.some((k) => typeof b[k] !== "boolean")) return { status: 422, body: { error: "Say on or off for each kind." } };
  const [row] = await db.select({ id: memberEmails.id }).from(memberEmails).where(eq(memberEmails.wallet, wallet.toLowerCase())).limit(1);
  if (!row) return { status: 409, body: { error: "Give an email address first." } };
  await db
    .update(memberEmails)
    .set({ notifyClaims: b.claims as boolean, notifyProfile: b.profile as boolean, notifyImpacts: b.impacts as boolean, updatedAt: new Date() })
    .where(eq(memberEmails.id, row.id));
  return { status: 200, body: { ok: true } };
}

/** Someone who is on no team any more keeps no address with us. */
export async function dropAddressIfNoTeam(db: DB, wallet: string): Promise<void> {
  const [still] = await db.select({ id: partnerMembers.id }).from(partnerMembers).where(and(eq(partnerMembers.wallet, wallet.toLowerCase()), isNull(partnerMembers.removedAt))).limit(1);
  if (!still) await db.delete(memberEmails).where(eq(memberEmails.wallet, wallet.toLowerCase()));
}
