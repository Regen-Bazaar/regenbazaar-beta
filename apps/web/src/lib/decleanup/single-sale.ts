// One DeCleanup cleanup sold through the normal submission: the validator types its number at approval, and
// everything is read again here from the chain. Nothing the browser says about the cleanup is trusted.
// Checked: DeCleanup approved it; the wallet that signed the report is the cleanup's submitter, or an owner of the
// smart wallet that submitted it; it has before and after photos; neither it nor a photo of it is registered.
// SERVER-ONLY.
import { CleanupTakenError, findCleanupHolder, normalizeCid, type CleanupHolder, type CleanupReservation } from "@rb/db/external-cleanups";
import type { DB } from "@rb/db";
import { parseAbi } from "viem";
import { CleanupNotFoundError, CleanupReadError, chainClient, listCleanupPhotos, readCleanup, type CleanupSummary, type DeCleanupCleanup, type ReadDeps } from "./read";
import { CLEANUP_SOURCES, isCleanupId, isCleanupSource, type CleanupSourceKey } from "./sources";

export interface CleanupRef {
  source: CleanupSourceKey;
  id: string;
}

export function parseCleanupRef(raw: unknown): CleanupRef | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { source, id } = raw as Record<string, unknown>;
  return isCleanupSource(source) && isCleanupId(id) ? { source, id } : null;
}

/** DeCleanup impacts are sold on Celo only: Celo Sepolia during the beta, Celo later. */
export const SALE_CHAIN_IDS = [11142220, 42220];

export const isDeCleanupPartner = (name: string) => name.trim().toLowerCase() === "decleanup";

const safeAbi = parseAbi(["function getOwners() view returns (address[])"]);

/**
 * Does `wallet` own the cleanup? Either it submitted it itself, or the submitter is a smart wallet on that chain
 * whose getOwners() lists it (a Safe, as DeCleanup's gasless sign-in makes). Other smart wallets are refused.
 */
export async function cleanupOwnership(c: DeCleanupCleanup, wallet: string, deps: ReadDeps = {}): Promise<"submitter" | "safe_owner" | null> {
  const me = wallet.toLowerCase();
  if (c.submitter === me) return "submitter";
  const source = CLEANUP_SOURCES[c.source];
  const client = chainClient(source, deps);
  const address = c.submitter as `0x${string}`;
  let code: string | undefined;
  try {
    code = await client.getCode({ address });
  } catch (e) {
    throw new CleanupReadError(source, e);
  }
  if (!code || code === "0x") return null;
  try {
    const owners = await client.readContract({ address, abi: safeAbi, functionName: "getOwners" });
    return owners.some((o) => o.toLowerCase() === me) ? "safe_owner" : null;
  } catch (e) {
    // a smart wallet without getOwners() is not a Safe: refused, not an outage
    if (/revert|returned no data/i.test(e instanceof Error ? e.message : "")) return null;
    throw new CleanupReadError(source, e);
  }
}

const photoCidsOf = (c: DeCleanupCleanup) => [c.beforePhotoCid, c.afterPhotoCid, c.recyclablesPhotoCid, c.recyclablesReceiptCid].filter((x) => x.trim());

const nameOf = (source: CleanupSourceKey, id: string) => `${CLEANUP_SOURCES[source].chainName} #${id}`;

/** What the validator should look at before approving. None of these refuses by itself: the validator decides. */
export function cleanupFlags(c: DeCleanupCleanup, others: CleanupSummary[] | null): string[] {
  const flags: string[] = [];
  const before = normalizeCid(c.beforePhotoCid);
  const after = normalizeCid(c.afterPhotoCid);
  const recyclables = normalizeCid(c.recyclablesPhotoCid);
  if (before && before === after) flags.push("The before and after photos are the same file.");
  if (recyclables && (recyclables === before || recyclables === after)) {
    flags.push(`The recyclables photo is the same file as the ${recyclables === before ? "before" : "after"} photo.`);
  }
  if (others) {
    const mine = new Set([before, after].filter(Boolean));
    const same = others.filter((o) => !(o.source === c.source && o.submissionId === c.submissionId) && o.photoCids.some((p) => mine.has(normalizeCid(p))));
    if (same.length) flags.push(`The same photo is also in ${same.slice(0, 8).map((o) => `${nameOf(o.source, o.submissionId)} (${o.status})`).join(", ")}.`);
  } else {
    flags.push("Could not compare the photos with other DeCleanup cleanups just now.");
  }
  if (c.formStatus === "none") flags.push("No impact form: DeCleanup holds no weight or bag count for this cleanup.");
  if (c.formStatus === "unreadable") flags.push("The impact form could not be read just now, so weight and bags are not shown.");
  return flags;
}

/** Cleanups of every source with their photos, or null when a chain did not answer. */
export async function otherCleanups(deps: ReadDeps = {}): Promise<CleanupSummary[] | null> {
  try {
    return (await Promise.all((Object.keys(CLEANUP_SOURCES) as CleanupSourceKey[]).map((k) => listCleanupPhotos(k, deps)))).flat();
  } catch {
    return null;
  }
}

export interface CleanupSale {
  cleanup: DeCleanupCleanup;
  ownerWallet: string; // lowercase: the wallet that signed the report
  ownership: "submitter" | "safe_owner";
  readAt: Date;
}

export type SaleCheck =
  | ({ ok: true } & CleanupSale)
  | { ok: false; status: number; error: string; cleanup?: DeCleanupCleanup; duplicate?: { holder: CleanupHolder; refused: Omit<CleanupReservation, "impactId"> } };

export function reservationOf(s: Omit<CleanupSale, "ownership">): Omit<CleanupReservation, "impactId"> {
  const c = s.cleanup;
  return {
    source: c.source,
    chainId: c.chainId,
    contract: c.contract,
    submissionId: c.submissionId,
    submitter: c.submitter,
    ownerWallet: s.ownerWallet,
    photoCids: photoCidsOf(c),
    snapshot: c,
    readAt: s.readAt,
  };
}

export async function checkCleanupSale(
  db: DB,
  impact: { id: string; submittedBy: string | null; chainId: number | null; payoutWallet: string },
  ref: CleanupRef,
  deps: ReadDeps = {},
): Promise<SaleCheck> {
  const refuse = (status: number, error: string, cleanup?: DeCleanupCleanup) => ({ ok: false as const, status, error, cleanup });
  if (impact.chainId === null || !SALE_CHAIN_IDS.includes(impact.chainId)) {
    return refuse(422, "a DeCleanup cleanup is sold on Celo only, and this impact was sent for another network");
  }
  // The creator is the wallet that signed the report: proven, and the same wallet that is paid.
  const owner = impact.submittedBy?.toLowerCase();
  if (!owner || owner !== impact.payoutWallet.toLowerCase()) {
    return refuse(422, "this report was not signed by the payout wallet, so ownership of a cleanup cannot be checked");
  }
  let cleanup: DeCleanupCleanup;
  let ownership: "submitter" | "safe_owner" | null;
  const readAt = new Date();
  // 503, not 502: the page reads 502 as "approved, but the listing failed"
  const unread = (e: unknown) => {
    if (e instanceof CleanupNotFoundError) return refuse(422, e.message);
    if (e instanceof CleanupReadError) return refuse(503, `${e.message}. Try again in a minute.`);
    throw e;
  };
  try {
    cleanup = await readCleanup(ref.source, ref.id, deps);
  } catch (e) {
    return unread(e);
  }
  const name = nameOf(cleanup.source, cleanup.submissionId);
  if (cleanup.status !== "approved") return refuse(422, `DeCleanup has not approved ${name}: it is ${cleanup.status}`, cleanup);
  if (cleanup.voided) return refuse(422, `DeCleanup has voided ${name}`, cleanup);
  try {
    ownership = await cleanupOwnership(cleanup, owner, deps);
  } catch (e) {
    return unread(e);
  }
  if (!ownership) {
    return refuse(422, `${name} was submitted by ${cleanup.submitter}, which is not the impact creator's wallet and not a Safe the impact creator owns`, cleanup);
  }
  if (!cleanup.beforePhotoCid.trim() || !cleanup.afterPhotoCid.trim()) return refuse(422, `${name} has no before and after photos`, cleanup);
  const sale = { cleanup, ownerWallet: owner, ownership, readAt };
  const refused = reservationOf(sale);
  const taken = await findCleanupHolder(db, refused);
  // the same impact approved again after a listing that already holds this cleanup is not a second use
  if (taken && !(taken.reason === "id" && taken.holder.impactId === impact.id)) {
    return {
      ok: false,
      status: 409,
      error: new CleanupTakenError(taken.reason, taken.holder).message,
      cleanup,
      ...(taken.reason === "photo" ? { duplicate: { holder: taken.holder, refused } } : {}),
    };
  }
  return { ok: true, ...sale };
}

/** What travels with the token about its DeCleanup record: public chain facts only, never the place. */
export function sourceBlock(c: DeCleanupCleanup) {
  return {
    platform: "DeCleanup" as const,
    chainId: c.chainId,
    contract: c.contract,
    submissionIds: [c.submissionId],
    approvers: c.approver ? [c.approver] : [],
    approvalTxs: c.approvalTx ? [c.approvalTx] : [],
    evidenceLevels: [c.evidenceLevel ?? "A"],
    ...(c.reportedWeightKg != null ? { reportedWeightKg: c.reportedWeightKg } : {}),
    ...(c.bags != null ? { bags: c.bags } : {}),
    ...(c.hypercertUri ? { hypercertUri: c.hypercertUri } : {}),
  };
}
