// A team action signed by the admin's wallet (see teamActionText): checked here, nonce spent once, and the signed
// text, message and signature kept on the action's log line. The shared access code has no wallet and cannot sign.
import { NextResponse } from "next/server";
import { checkSigned } from "./creator-auth";
import { consumeNonce, normalizeWallet, type Actor } from "./validator-auth";
import { ACTION_STATEMENT, actionResource, teamActionText, type TeamAction } from "./validator-constants";

export interface SignedAction {
  wallet: string;
  text: string;
  message: string;
  signature: string;
}

export type ActionCheck = { ok: true; signed: SignedAction | null } | { ok: false; response: NextResponse };

const refuse = (error: string) => ({ ok: false as const, response: NextResponse.json({ error }, { status: 401 }) });

/** `raw` is the request's `signed` field: { text, message, signature }. */
export async function checkTeamAction(actor: Actor, raw: unknown, expected: TeamAction, now = new Date()): Promise<ActionCheck> {
  if (actor.via !== "session") return { ok: true, signed: null };
  const NOT_SIGNED = "confirm this action with your wallet signature";
  if (!actor.wallet) return refuse(NOT_SIGNED);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return refuse(NOT_SIGNED);
  const { text, message, signature } = raw as Record<string, unknown>;
  if (typeof text !== "string" || typeof message !== "string" || typeof signature !== "string") return refuse(NOT_SIGNED);
  if (text.length > 2000 || message.length > 1000 || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return refuse(NOT_SIGNED);
  if (text !== teamActionText(expected)) return refuse("the signed action does not match this change; sign it again");
  const r = await checkSigned(message, signature, { statement: ACTION_STATEMENT, resources: [actionResource(text)] }, now);
  if (!r.ok) return refuse("the signature is not valid; sign it again");
  const wallet = normalizeWallet(actor.wallet);
  if (r.wallet !== wallet) return refuse("sign with the wallet you signed in with");
  if (!(await consumeNonce(r.nonce))) return refuse("this signature was already used or has expired; sign it again");
  return { ok: true, signed: { wallet, text, message, signature } };
}
