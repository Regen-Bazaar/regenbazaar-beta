// Reads one DeCleanup cleanup from its contract and returns one record shape for every contract version. Read-only:
// nothing is ever sent to these chains. SERVER-ONLY.
// ABIs from DeCleanup-Network/decleanup-main-celo (commit feebe97): contracts/contracts/Submission.sol and
// frontend/src/lib/blockchain/base-miniapp.ts.
import { BaseError, ContractFunctionRevertedError, createPublicClient, http, parseAbi, zeroAddress, zeroHash, type PublicClient } from "viem";
import { base, celo } from "viem/chains";
import { fetchCleanupForm, type CleanupForm, type FormDeps } from "./form";
import { CLEANUP_SOURCES, isCleanupId, type CleanupSource, type CleanupSourceKey } from "./sources";

export const submissionV1Abi = parseAbi([
  "struct Submission { uint256 id; address submitter; string dataURI; string beforePhotoHash; string afterPhotoHash; string impactFormDataHash; int256 latitude; int256 longitude; uint256 timestamp; uint8 status; address approver; uint256 processedTimestamp; bool rewarded; uint256 feePaid; bool feeRefunded; bool hasImpactForm; bool hasRecyclables; string recyclablesPhotoHash; string recyclablesReceiptHash; }",
  "function getSubmissionDetails(uint256 submissionId) view returns (Submission)",
  "function getSubmissionBatch(uint256 startIndex, uint256 batchSize) view returns (Submission[])",
  "function submissionCount() view returns (uint256)",
  "function verificationHash(uint256 submissionId) view returns (bytes32)",
  "event SubmissionApproved(uint256 indexed submissionId, address indexed approver, uint256 timestamp)",
  "error SUBMISSION__SubmissionNotFound(uint256 submissionId)",
]);

export const baseCleanupAbi = parseAbi([
  "struct Cleanup { address user; string beforePhotoHash; string afterPhotoHash; uint256 timestamp; uint256 latitude; uint256 longitude; bool verified; bool claimed; bool rejected; uint8 level; address referrer; bool hasImpactForm; string impactReportHash; }",
  "function getCleanup(uint256 cleanupId) view returns (Cleanup)",
  "function cleanupCounter() view returns (uint256)",
]);

export type CleanupStatus = "pending" | "approved" | "rejected";

export interface DeCleanupCleanup extends Partial<CleanupForm> {
  schemaVersion: 1;
  source: CleanupSourceKey;
  chainId: number;
  contract: string; // lowercase
  submissionId: string;
  submitter: string; // lowercase; may be a smart wallet
  status: CleanupStatus;
  approver: string | null;
  approvedAt: string | null; // ISO
  approvalTx: string | null;
  submittedAt: string | null; // upload time, not the time of the cleanup
  lat: number | null; // kept in the private snapshot only, never published
  lon: number | null;
  beforePhotoCid: string;
  afterPhotoCid: string;
  formCid: string;
  recyclablesPhotoCid: string;
  recyclablesReceiptCid: string;
  verificationHash: string | null;
  formStatus: "read" | "none" | "unreadable";
  formError?: string;
  // Fields DeCleanup does not record yet (planned changes). Missing = level A, not voided.
  ownerWallet?: string;
  evidenceLevel?: "A" | "B" | "C" | "D";
  evidencedWeightKg?: number | null;
  bagPhotoCid?: string;
  participants?: number;
  voided?: boolean;
  hypercertUri?: string;
}

export class CleanupNotFoundError extends Error {
  constructor(source: CleanupSource, id: string) {
    super(`there is no cleanup #${id} on ${source.chainName}`);
    this.name = "CleanupNotFoundError";
  }
}

export class CleanupReadError extends Error {
  constructor(source: CleanupSource, cause: unknown) {
    const why = cause instanceof BaseError ? cause.shortMessage : cause instanceof Error ? cause.message : String(cause);
    super(`could not read DeCleanup on ${source.chainName}: ${why.slice(0, 160)}`);
    this.name = "CleanupReadError";
  }
}

export type ChainReader = Pick<PublicClient, "readContract" | "getCode" | "getBlock" | "getContractEvents">;

export interface ReadDeps extends FormDeps {
  client?: (source: CleanupSource) => ChainReader;
}

export function chainClient(source: CleanupSource, deps: ReadDeps = {}): ChainReader {
  if (deps.client) return deps.client(source);
  const chain = source.chainId === base.id ? base : celo;
  return createPublicClient({ chain, transport: http(process.env[source.rpcEnv] || undefined, { timeout: 10_000 }) }) as ChainReader;
}

const iso = (seconds: bigint): string | null => (seconds > 0n && seconds < 100_000_000_000n ? new Date(Number(seconds) * 1000).toISOString() : null);
const coordinate = (v: bigint, offset: number, limit: number): number | null => {
  const n = Number(v) / 1e6 - offset;
  return Number.isFinite(n) && Math.abs(n) <= limit ? Math.round(n * 1e6) / 1e6 : null;
};
const wallet = (a: string): string | null => (a === zeroAddress ? null : a.toLowerCase());
const STATUS: CleanupStatus[] = ["pending", "approved", "rejected"];

type ChainRecord = Omit<DeCleanupCleanup, "schemaVersion" | "source" | "chainId" | "contract" | "submissionId" | "formStatus">;

async function readSubmissionV1(client: ChainReader, source: CleanupSource, id: string): Promise<ChainRecord> {
  const address = source.contract;
  let s;
  try {
    s = await client.readContract({ address, abi: submissionV1Abi, functionName: "getSubmissionDetails", args: [BigInt(id)] });
  } catch (e) {
    const reverted = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    if (reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName === "SUBMISSION__SubmissionNotFound") throw new CleanupNotFoundError(source, id);
    throw new CleanupReadError(source, e);
  }
  if (s.id !== BigInt(id) || s.submitter === zeroAddress) throw new CleanupNotFoundError(source, id);
  const status = STATUS[s.status];
  if (!status) throw new CleanupReadError(source, new Error(`unknown status ${s.status}`));
  const hash = await client
    .readContract({ address, abi: submissionV1Abi, functionName: "verificationHash", args: [BigInt(id)] })
    .catch(() => zeroHash);
  const approved = status === "approved";
  return {
    submitter: s.submitter.toLowerCase(),
    status,
    approver: approved ? wallet(s.approver) : null,
    approvedAt: approved ? iso(s.processedTimestamp) : null,
    approvalTx: null,
    submittedAt: iso(s.timestamp),
    lat: coordinate(s.latitude, 0, 90),
    lon: coordinate(s.longitude, 0, 180),
    beforePhotoCid: s.beforePhotoHash,
    afterPhotoCid: s.afterPhotoHash,
    formCid: s.impactFormDataHash,
    recyclablesPhotoCid: s.recyclablesPhotoHash,
    recyclablesReceiptCid: s.recyclablesReceiptHash,
    verificationHash: hash === zeroHash ? null : hash,
  };
}

async function readBaseCleanup(client: ChainReader, source: CleanupSource, id: string): Promise<ChainRecord> {
  let c;
  try {
    c = await client.readContract({ address: source.contract, abi: baseCleanupAbi, functionName: "getCleanup", args: [BigInt(id)] });
  } catch (e) {
    throw new CleanupReadError(source, e);
  }
  if (c.user === zeroAddress) throw new CleanupNotFoundError(source, id);
  return {
    submitter: c.user.toLowerCase(),
    status: c.rejected ? "rejected" : c.verified ? "approved" : "pending",
    approver: null, // this contract does not record who verified
    approvedAt: null,
    approvalTx: null,
    submittedAt: iso(c.timestamp),
    // stored without a sign: latitude + 90 and longitude + 180
    lat: coordinate(c.latitude, 90, 90),
    lon: coordinate(c.longitude, 180, 180),
    beforePhotoCid: c.beforePhotoHash,
    afterPhotoCid: c.afterPhotoHash,
    formCid: c.hasImpactForm ? c.impactReportHash : "",
    recyclablesPhotoCid: "",
    recyclablesReceiptCid: "",
    verificationHash: null,
  };
}

/** The cleanup as it is on its chain now, with its impact form. Throws CleanupNotFoundError or CleanupReadError. */
export async function readCleanup(key: CleanupSourceKey, id: string, deps: ReadDeps = {}): Promise<DeCleanupCleanup> {
  const source = CLEANUP_SOURCES[key];
  if (!isCleanupId(id)) throw new CleanupNotFoundError(source, String(id).slice(0, 20));
  const client = chainClient(source, deps);
  const record = source.reader === "submission-v1" ? await readSubmissionV1(client, source, id) : await readBaseCleanup(client, source, id);
  const read = record.formCid.trim() ? await fetchCleanupForm(record.formCid, deps) : null;
  return {
    schemaVersion: 1,
    source: key,
    chainId: source.chainId,
    contract: source.contract,
    submissionId: id,
    ...record,
    ...(read?.status === "read" ? read.form : {}),
    formStatus: read ? read.status : "none",
    ...(read?.status === "unreadable" ? { formError: read.error } : {}),
  };
}

/**
 * The transaction that approved a Celo cleanup, for the public provenance link. The contract stores the time of the
 * approval, not the transaction: the block with that time is searched and its approval event read. Null when it
 * cannot be found (public gateways may not keep old blocks) or the search outlasts its time budget: an approval
 * never waits long on it.
 */
export async function findApprovalTx(c: DeCleanupCleanup, deps: ReadDeps = {}, budgetMs = 8000): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, budgetMs, null);
  });
  try {
    return await Promise.race([searchApprovalTx(c, deps, Date.now() + budgetMs), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function searchApprovalTx(c: DeCleanupCleanup, deps: ReadDeps, deadline: number): Promise<string | null> {
  const source = CLEANUP_SOURCES[c.source];
  if (source.reader !== "submission-v1" || !c.approvedAt) return null;
  try {
    const client = chainClient(source, deps);
    const at = BigInt(Math.round(Date.parse(c.approvedAt) / 1000));
    let low = 0n;
    let high = (await client.getBlock()).number!;
    while (low < high) {
      if (Date.now() > deadline) return null;
      const mid = (low + high) / 2n;
      if ((await client.getBlock({ blockNumber: mid })).timestamp < at) low = mid + 1n;
      else high = mid;
    }
    const [event] = await client.getContractEvents({
      address: source.contract,
      abi: submissionV1Abi,
      eventName: "SubmissionApproved",
      args: { submissionId: BigInt(c.submissionId) },
      fromBlock: low,
      toBlock: low,
    });
    return event?.transactionHash ?? null;
  } catch {
    return null;
  }
}

export interface CleanupSummary {
  source: CleanupSourceKey;
  submissionId: string;
  status: CleanupStatus;
  photoCids: string[];
}

const SCAN_LIMIT = 2000;
const PAGE = 50;

/** Every cleanup of one source with its photos, to find the same photos used twice. */
export async function listCleanupPhotos(key: CleanupSourceKey, deps: ReadDeps = {}): Promise<CleanupSummary[]> {
  const source = CLEANUP_SOURCES[key];
  const client = chainClient(source, deps);
  const out: CleanupSummary[] = [];
  try {
    if (source.reader === "submission-v1") {
      const count = Number(await client.readContract({ address: source.contract, abi: submissionV1Abi, functionName: "submissionCount" }));
      for (let start = Math.max(0, count - SCAN_LIMIT); start < count; start += PAGE) {
        const page = await client.readContract({ address: source.contract, abi: submissionV1Abi, functionName: "getSubmissionBatch", args: [BigInt(start), BigInt(PAGE)] });
        for (const s of page) {
          out.push({ source: key, submissionId: s.id.toString(), status: STATUS[s.status] ?? "pending", photoCids: [s.beforePhotoHash, s.afterPhotoHash, s.recyclablesPhotoHash].filter(Boolean) });
        }
      }
    } else {
      const count = Number(await client.readContract({ address: source.contract, abi: baseCleanupAbi, functionName: "cleanupCounter" }));
      // ids start at 1; the counter is the highest id or the next one, so one past it is tried and skipped when empty
      for (let id = Math.max(1, count - SCAN_LIMIT); id <= count; id++) {
        const c = await client.readContract({ address: source.contract, abi: baseCleanupAbi, functionName: "getCleanup", args: [BigInt(id)] });
        if (c.user === zeroAddress) continue;
        out.push({ source: key, submissionId: String(id), status: c.rejected ? "rejected" : c.verified ? "approved" : "pending", photoCids: [c.beforePhotoHash, c.afterPhotoHash].filter(Boolean) });
      }
    }
  } catch (e) {
    throw new CleanupReadError(source, e);
  }
  return out;
}
