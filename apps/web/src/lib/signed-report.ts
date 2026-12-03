// A report sent with the payout wallet's signature: POST { report, message, signature }, where `report` is the
// report as JSON text and the signed Sign-In with Ethereum message names its hash. Shared by "Send for verification"
// (POST /api/submissions) and "Edit and send again" (POST /api/submissions/<id>/edit). Checks everything but the
// nonce store; the caller spends the nonce once its own checks pass.
import { isAddress } from "viem";
import { checkSubmitSignature } from "./creator-auth";
import { normalizeWallet } from "./validator-auth";
import { parseSubmitBody, type SubmitBody } from "./submit-body";

export const NOT_SIGNED = "sign the impact with your payout wallet to send it";
const MAX_REPORT_BYTES = 64 * 1024;

export type SignedReport =
  | {
      ok: true;
      body: SubmitBody;
      raw: Record<string, unknown>; // the report as sent, before the field checks
      report: string;
      message: string;
      signature: string;
      signed: { wallet: string; nonce: string; chainId: number };
    }
  | { ok: false; status: number; error: string };

/** `chainId`: the network the signature must name; null when the caller checks it against a stored report. */
export async function readSignedReport(req: Request, chainId: number | null): Promise<SignedReport> {
  let envelope: unknown;
  try {
    envelope = await req.json();
  } catch {
    return { ok: false, status: 400, error: "invalid json" };
  }
  const { report, message, signature } = (envelope && typeof envelope === "object" && !Array.isArray(envelope) ? envelope : {}) as Record<string, unknown>;
  if (typeof report !== "string" || typeof message !== "string" || typeof signature !== "string") return { ok: false, status: 401, error: NOT_SIGNED };
  if (report.length > MAX_REPORT_BYTES) return { ok: false, status: 413, error: "the impact is too large" };
  if (message.length > 1000 || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return { ok: false, status: 401, error: NOT_SIGNED };
  let raw: unknown;
  try {
    raw = JSON.parse(report);
  } catch {
    return { ok: false, status: 400, error: "invalid json" };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, status: 400, error: "invalid json" };
  const checked = parseSubmitBody(raw as Record<string, unknown>);
  if (!checked.ok) return { ok: false, status: 422, error: checked.error };
  const signed = await checkSubmitSignature(message, signature, report);
  if (!signed.ok) return { ok: false, status: 401, error: "the wallet signature does not match this impact; sign it again" };
  if (chainId !== null && signed.chainId !== chainId) return { ok: false, status: 401, error: "the signature was made for another network; sign it again" };
  // A payout wallet in the report, if any, must be the signer.
  const given = checked.value.payoutWallet;
  if (given && (!isAddress(given) || normalizeWallet(given) !== signed.wallet)) {
    return { ok: false, status: 422, error: "the payout wallet must be the wallet that signs the impact" };
  }
  return { ok: true, body: checked.value, raw: raw as Record<string, unknown>, report, message, signature, signed: { wallet: signed.wallet, nonce: signed.nonce, chainId: signed.chainId } };
}
