// The registry of partner cleanups used on Regen Bazaar (tables external_cleanups, external_cleanup_photos).
// One cleanup is in at most one impact, forever: nothing here ever deletes or frees a row. A cleanup is refused
// when its (source, chain, contract, id) is taken, or when ANY of its photos is already registered, from any
// source and in any state (the same cleanup can be recorded on two chains).
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "./client.ts";
import { externalCleanupPhotos, externalCleanups } from "./schema.ts";

export interface CleanupKey {
  source: string;
  chainId: number;
  contract: string;
  submissionId: string; // uint256 as decimal text
}

export interface CleanupReservation extends CleanupKey {
  impactId: string;
  submitter: string;
  ownerWallet: string | null;
  photoCids: string[];
  snapshot: unknown;
  readAt: Date;
}

export type CleanupHolder = typeof externalCleanups.$inferSelect;

export class CleanupTakenError extends Error {
  readonly reason: "id" | "photo";
  readonly holder: CleanupHolder;
  constructor(reason: "id" | "photo", holder: CleanupHolder) {
    const of = `${holder.source} #${holder.submissionId}`;
    super(
      reason === "photo"
        ? `a photo of this cleanup is already registered with ${of}; the same cleanup can be used only once`
        : holder.state === "duplicate"
          ? `this cleanup (${of}) was refused before: its photos are registered with another cleanup`
          : `this cleanup (${of}) is already registered on Regen Bazaar; a cleanup can be used only once`,
    );
    this.name = "CleanupTakenError";
    this.reason = reason;
    this.holder = holder;
  }
}

const MAX_CID = 128; // external_cleanup_photos.cid
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base32(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(value >> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base58(text: string): Uint8Array {
  let n = 0n;
  for (const ch of text) n = n * 58n + BigInt(BASE58.indexOf(ch));
  const hex = n.toString(16);
  return Uint8Array.from(Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex"));
}

/**
 * One spelling for one file: "ipfs://x", "https://gateway/ipfs/x" and a version 0 "Qm…" identifier all become the
 * same text, so a different spelling cannot register a photo twice. Anything else is kept as it is (trimmed).
 * Empty input gives an empty string. A text too long to be an identifier is kept as its fingerprint. A re-encoded or cropped copy of a photo has another identifier and is not caught.
 */
export function normalizeCid(raw: string): string {
  let s = raw.trim();
  s = s.replace(/^ipfs:\/\/(ipfs\/)?/i, "").replace(/^https?:\/\/[^/]+\/ipfs\//i, "");
  s = s.split(/[?#]/)[0];
  let end = s.length; // trailing slashes by hand: /\/+$/ is quadratic on a long run of "/" not at the end
  while (end > 0 && s[end - 1] === "/") end--;
  s = s.slice(0, end);
  const sub = /^https?:\/\/(b[a-z2-7]{20,})\.ipfs\.[^/]+/i.exec(s);
  if (sub) s = sub[1];
  if (/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(s)) return `b${base32(Uint8Array.from([1, 0x70, ...base58(s)]))}`;
  if (/^b[a-z2-7]{20,}$/i.test(s)) s = s.toLowerCase();
  // the submitter of a cleanup chooses this text: it must always fit the column
  return s.length > MAX_CID ? `sha256:${createHash("sha256").update(s).digest("hex")}` : s;
}

const cidsOf = (photoCids: string[]) => [...new Set(photoCids.map(normalizeCid).filter(Boolean))];

/** The row that already blocks this cleanup, or null. Read-only: used before anything is sent on-chain. */
export async function findCleanupHolder(
  db: DB,
  c: CleanupKey & { photoCids: string[] },
): Promise<{ reason: "id" | "photo"; holder: CleanupHolder } | null> {
  const [same] = await db
    .select()
    .from(externalCleanups)
    .where(
      and(
        eq(externalCleanups.source, c.source),
        eq(externalCleanups.chainId, c.chainId),
        eq(externalCleanups.contract, c.contract.toLowerCase()),
        eq(externalCleanups.submissionId, c.submissionId),
      ),
    )
    .limit(1);
  if (same) return { reason: "id", holder: same };
  const cids = cidsOf(c.photoCids);
  if (!cids.length) return null;
  const [photo] = await db
    .select({ holder: externalCleanups })
    .from(externalCleanupPhotos)
    .innerJoin(externalCleanups, eq(externalCleanups.id, externalCleanupPhotos.cleanupId))
    .where(inArray(externalCleanupPhotos.cid, cids))
    .limit(1);
  return photo ? { reason: "photo", holder: photo.holder } : null;
}

const row = (c: Omit<CleanupReservation, "impactId">, cids: string[]) => ({
  source: c.source,
  chainId: c.chainId,
  contract: c.contract.toLowerCase(),
  submissionId: c.submissionId,
  submitter: c.submitter.toLowerCase(),
  ownerWallet: c.ownerWallet?.toLowerCase() ?? null,
  photoCids: cids,
  snapshot: c.snapshot,
  readAt: c.readAt,
});

/**
 * Registers one cleanup for one impact. Call it inside the transaction that writes the listing, so that neither
 * exists without the other. Throws CleanupTakenError when the cleanup or one of its photos is already registered;
 * when two calls run at once, the database's unique keys let exactly one through.
 */
export async function reserveCleanup(db: DB, c: CleanupReservation, state: "reserved" | "listed" = "reserved"): Promise<{ id: string }> {
  const cids = cidsOf(c.photoCids);
  if (!cids.length) throw new Error("a cleanup without photos cannot be registered");
  try {
    // a transaction of its own (a savepoint inside the caller's): the cleanup row and its photos, or nothing
    return await db.transaction(async (tx) => {
      const taken = await findCleanupHolder(tx as unknown as DB, { ...c, photoCids: cids });
      if (taken) throw new CleanupTakenError(taken.reason, taken.holder);
      const [r] = await tx
        .insert(externalCleanups)
        .values({ ...row(c, cids), impactId: c.impactId, state })
        .returning({ id: externalCleanups.id });
      await tx.insert(externalCleanupPhotos).values(cids.map((cid) => ({ cid, cleanupId: r.id })));
      return r;
    });
  } catch (e) {
    if (e instanceof CleanupTakenError) throw e;
    // lost a race: another approval registered it between our check and our insert
    const taken = await findCleanupHolder(db, { ...c, photoCids: cids }).catch(() => null);
    if (taken) throw new CleanupTakenError(taken.reason, taken.holder);
    throw e;
  }
}

/**
 * Writes down a cleanup refused because one of its photos belongs to another row (state "duplicate"), so the pair is
 * visible later. Its other photos are not registered: it was never used. Nothing is written when it already has a row.
 */
export async function noteDuplicateCleanup(db: DB, c: Omit<CleanupReservation, "impactId">, duplicateOf: string): Promise<void> {
  await db
    .insert(externalCleanups)
    .values({ ...row(c, cidsOf(c.photoCids)), state: "duplicate", duplicateOf })
    .onConflictDoNothing();
}
