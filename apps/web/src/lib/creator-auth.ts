// Creator sign-in for "My impacts" (next-version 2.6 "Sign-in details"). The same mechanism as validator sign-in
// (Sign-In with Ethereum built into viem, one-time numbers, a cookie that page code cannot read, only the cookie's
// fingerprint in the database), with its own statement, its own cookie and its own table: a creator session never
// passes a validator check, a validator session is never read here, and a wallet that is both has two sessions.
// One session = one wallet: it sees and acts only on impacts paid to that wallet (no organisation-wide access).
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { createSiweMessage, parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { isAddress, recoverMessageAddress } from "viem";
import { creatorSessions } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { SITE_URL } from "./site";
import { hashToken, normalizeWallet, readCookie, sameOrigin, siteHost, siteOrigin } from "./validator-auth";
import { CREATOR_SIGN_IN_STATEMENT, SUBMIT_STATEMENT, reportResource } from "./creator-constants";

export { CREATOR_SIGN_IN_STATEMENT, SUBMIT_STATEMENT, reportResource };
export const CREATOR_COOKIE = "rb_creator";
export const CREATOR_SESSION_SECONDS = 7 * 24 * 3600;
const MAX_MESSAGE_LIFETIME_MS = 10 * 60_000;

export type CreatorCheck = { ok: true; wallet: string; nonce: string } | { ok: false; reason: string };

/**
 * Checks a Sign-In with Ethereum message made on this site with the given statement (and exactly the given
 * resources), and its signature. Not the nonce store. Ordinary wallets only. Used for creator sign-in, a creator's
 * report and a validator's approval.
 */
export async function checkSigned(message: string, signature: string, expected: { statement: string; resources?: string[] }, now: Date): Promise<CreatorCheck & { chainId?: number }> {
  try {
    const parsed = parseSiweMessage(message);
    const { address, nonce, issuedAt, expirationTime, uri, chainId, version, statement, domain, resources } = parsed;
    if (!address || !nonce || !issuedAt || !expirationTime || !uri || !chainId || version !== "1" || !domain) return { ok: false, reason: "incomplete message" };
    if (statement !== expected.statement) return { ok: false, reason: "wrong statement" };
    if (JSON.stringify(resources ?? []) !== JSON.stringify(expected.resources ?? [])) return { ok: false, reason: "signed for other content" };
    if (domain !== siteHost()) return { ok: false, reason: "message made for another site" };
    if (new URL(uri).origin !== siteOrigin()) return { ok: false, reason: "message made for another address" };
    // Strict round trip: no extra lines or fields can ride along inside what the wallet signed.
    const rebuilt = createSiweMessage({ address, chainId, domain, nonce, uri, version: "1", statement, issuedAt, expirationTime, ...(expected.resources?.length ? { resources: expected.resources } : {}) });
    if (rebuilt !== message) return { ok: false, reason: "message is not in the expected form" };
    if (!validateSiweMessage({ message: parsed as never, domain: siteHost(), time: now })) return { ok: false, reason: "expired or not yet valid" };
    if (issuedAt.getTime() > now.getTime() + 60_000) return { ok: false, reason: "issued in the future" };
    if (expirationTime.getTime() - issuedAt.getTime() > MAX_MESSAGE_LIFETIME_MS) return { ok: false, reason: "lifetime too long" };
    if (!isAddress(address)) return { ok: false, reason: "bad address" };
    const signer = await recoverMessageAddress({ message, signature: signature as `0x${string}` });
    if (normalizeWallet(signer) !== normalizeWallet(address)) return { ok: false, reason: "signature does not match the wallet" };
    return { ok: true, wallet: normalizeWallet(address), nonce, chainId };
  } catch {
    return { ok: false, reason: "invalid message or signature" };
  }
}

/** Checks the sign-in message and signature (not the nonce store). Ordinary wallets only. */
export async function checkCreatorSignIn(message: string, signature: string, now = new Date()): Promise<CreatorCheck> {
  const r = await checkSigned(message, signature, { statement: CREATOR_SIGN_IN_STATEMENT }, now);
  return r.ok ? { ok: true, wallet: r.wallet, nonce: r.nonce } : r;
}

/**
 * Checks the signature a creator gives when sending a report: the message names this site, the report statement
 * and the hash of exactly `report` (the text the server then reads). Not the nonce store. The network is returned
 * so the caller can hold it to the network the report is listed on.
 */
export async function checkSubmitSignature(
  message: string,
  signature: string,
  report: string,
  now = new Date(),
): Promise<{ ok: true; wallet: string; nonce: string; chainId: number } | { ok: false; reason: string }> {
  const r = await checkSigned(message, signature, { statement: SUBMIT_STATEMENT, resources: [reportResource(report)] }, now);
  return r.ok ? { ok: true, wallet: r.wallet, nonce: r.nonce, chainId: r.chainId ?? 0 } : r;
}

export async function createCreatorSession(db: DB, wallet: string): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await db.insert(creatorSessions).values({ tokenHash: hashToken(token), wallet: normalizeWallet(wallet), expiresAt: new Date(Date.now() + CREATOR_SESSION_SECONDS * 1000) });
  return token;
}

export const creatorCookie = (token: string, maxAge = CREATOR_SESSION_SECONDS) =>
  `${CREATOR_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${SITE_URL.startsWith("https:") ? "; Secure" : ""}`;

/** The wallet this browser proved, or null. State-changing requests must come from our own site. Never throws on a bad cookie. */
export async function creatorSessionWallet(db: DB, req: Request): Promise<string | null> {
  const token = readCookie(req, CREATOR_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const safe = req.method === "GET" || req.method === "HEAD";
  if (!safe && !sameOrigin(req)) return null;
  const [row] = await db
    .select({ wallet: creatorSessions.wallet })
    .from(creatorSessions)
    .where(and(eq(creatorSessions.tokenHash, hashToken(token)), isNull(creatorSessions.revokedAt), gt(creatorSessions.expiresAt, new Date())))
    .limit(1);
  return row?.wallet ?? null;
}

export async function endCreatorSession(db: DB, req: Request): Promise<void> {
  const token = readCookie(req, CREATOR_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return;
  await db.update(creatorSessions).set({ revokedAt: new Date() }).where(and(eq(creatorSessions.tokenHash, hashToken(token)), isNull(creatorSessions.revokedAt)));
}
