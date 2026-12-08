// One-time invitation links. The link holds a random 32-byte value; the database keeps only its fingerprint.
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { partnerInvites, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";

export const INVITE_DAYS = 14;

export const fingerprint = (token: string) => createHash("sha256").update(token).digest("hex");
export const isInviteToken = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);

/** Makes a new link for a partner. Any earlier unused link of that partner stops working. */
export async function makeInvite(db: Pick<DB, "update" | "insert">, partnerId: string, createdBy: string, now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 24 * 3600_000);
  await db
    .update(partnerInvites)
    .set({ revokedAt: now })
    .where(and(eq(partnerInvites.partnerId, partnerId), isNull(partnerInvites.usedAt), isNull(partnerInvites.revokedAt)));
  await db.insert(partnerInvites).values({ partnerId, tokenHash: fingerprint(token), createdBy, createdAt: now, expiresAt });
  return { token, expiresAt: expiresAt.toISOString() };
}

export type InviteState = "open" | "used" | "expired" | "replaced";

/** The link's row, its partner and whether it still works. Null: no such link. */
export async function findInvite(db: DB, token: unknown, now = new Date()) {
  if (!isInviteToken(token)) return null;
  const [row] = await db
    .select({ invite: partnerInvites, partner: partners })
    .from(partnerInvites)
    .innerJoin(partners, eq(partnerInvites.partnerId, partners.id))
    .where(eq(partnerInvites.tokenHash, fingerprint(token)))
    .limit(1);
  if (!row) return null;
  const { invite, partner } = row;
  let state: InviteState = "open";
  if (invite.usedAt) state = "used";
  else if (invite.revokedAt) state = "replaced";
  else if (invite.expiresAt.getTime() <= now.getTime()) state = "expired";
  // Made for a record that can no longer be signed for (suspended or ended since).
  else if (!["invited", "active", "closed"].includes(partner.status)) state = "replaced";
  return { invite, partner, state };
}

/** The newest link of each partner, for the admin's list. */
export async function latestInvites(db: DB) {
  const rows = await db.select().from(partnerInvites).where(isNull(partnerInvites.revokedAt)).orderBy(desc(partnerInvites.createdAt));
  const out = new Map<string, { createdAt: string; expiresAt: string; used: boolean }>();
  for (const r of rows) {
    if (!out.has(r.partnerId)) out.set(r.partnerId, { createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt.toISOString(), used: !!r.usedAt });
  }
  return out;
}
