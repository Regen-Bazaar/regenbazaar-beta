// A buyer's own choice to be listed (gamification 2.5): the wallet signs one message, and the browser that signed
// keeps a cookie that page code cannot read. Its own statement and its own cookie: a message signed to sign in as
// a validator or a creator is refused here, and this cookie opens nothing but the buyer's own board profile.
// Only the cookie's fingerprint is stored, on the profile row; leaving the board deletes the row and with it the session.
import { randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { createSiweMessage, parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { isAddress, recoverMessageAddress } from "viem";
import { buyerProfiles } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { SITE_URL } from "./site";
import { hashToken, normalizeWallet, readCookie, sameOrigin, siteHost, siteOrigin } from "./validator-auth";
import { BOARD_STATEMENT } from "./board-constants";

export const BOARD_COOKIE = "rb_board";
export const BOARD_SESSION_SECONDS = 30 * 24 * 3600;
const MAX_MESSAGE_LIFETIME_MS = 10 * 60_000;

export type BoardCheck = { ok: true; wallet: string; nonce: string } | { ok: false; reason: string };

/** Checks the message and its signature (not the one-time number). Ordinary wallets only. */
export async function checkBoardMessage(message: string, signature: string, now = new Date()): Promise<BoardCheck> {
  try {
    const parsed = parseSiweMessage(message);
    const { address, nonce, issuedAt, expirationTime, uri, chainId, version, statement, domain } = parsed;
    if (!address || !nonce || !issuedAt || !expirationTime || !uri || !chainId || version !== "1" || !domain) return { ok: false, reason: "incomplete message" };
    if (statement !== BOARD_STATEMENT) return { ok: false, reason: "wrong statement" };
    if (domain !== siteHost()) return { ok: false, reason: "message made for another site" };
    if (new URL(uri).origin !== siteOrigin()) return { ok: false, reason: "message made for another address" };
    // Strict round trip: no extra lines or fields can ride along inside what the wallet signed.
    const rebuilt = createSiweMessage({ address, chainId, domain, nonce, uri, version: "1", statement, issuedAt, expirationTime });
    if (rebuilt !== message) return { ok: false, reason: "message is not in the expected form" };
    if (!validateSiweMessage({ message: parsed as never, domain: siteHost(), time: now })) return { ok: false, reason: "expired or not yet valid" };
    if (issuedAt.getTime() > now.getTime() + 60_000) return { ok: false, reason: "issued in the future" };
    if (expirationTime.getTime() - issuedAt.getTime() > MAX_MESSAGE_LIFETIME_MS) return { ok: false, reason: "lifetime too long" };
    if (!isAddress(address)) return { ok: false, reason: "bad address" };
    const signer = await recoverMessageAddress({ message, signature: signature as `0x${string}` });
    if (normalizeWallet(signer) !== normalizeWallet(address)) return { ok: false, reason: "signature does not match the wallet" };
    return { ok: true, wallet: normalizeWallet(address), nonce };
  } catch {
    return { ok: false, reason: "invalid message or signature" };
  }
}

/** A fresh cookie value for this profile; the previous browser's cookie stops working. */
export async function startBoardSession(db: DB, wallet: string): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await db
    .update(buyerProfiles)
    .set({ sessionHash: hashToken(token), sessionExpiresAt: new Date(Date.now() + BOARD_SESSION_SECONDS * 1000) })
    .where(eq(buyerProfiles.wallet, normalizeWallet(wallet)));
  return token;
}

export const boardCookie = (token: string, maxAge = BOARD_SESSION_SECONDS) =>
  `${BOARD_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${SITE_URL.startsWith("https:") ? "; Secure" : ""}`;

/** The board profile this browser proved, or null. State-changing requests must come from our own site. */
export async function boardSessionProfile(db: DB, req: Request) {
  const token = readCookie(req, BOARD_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const safe = req.method === "GET" || req.method === "HEAD";
  if (!safe && !sameOrigin(req)) return null;
  const [row] = await db
    .select()
    .from(buyerProfiles)
    .where(and(eq(buyerProfiles.sessionHash, hashToken(token)), gt(buyerProfiles.sessionExpiresAt, new Date())))
    .limit(1);
  return row ?? null;
}
