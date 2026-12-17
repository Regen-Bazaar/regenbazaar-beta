// The events the purchase record job reads, and the one place that turns a raw log into a row.
// Pure: no database and no network here.
import { decodeEventLog, toEventSelector, type AbiEvent } from "viem";
import type { Hex, RecordedChain, RecordedContract } from "./contracts";

const ev = <const T extends AbiEvent>(e: T) => e;

// ERC-1155 (both tRWI versions): every mint, transfer and burn of editions.
const TransferSingle = ev({
  type: "event",
  name: "TransferSingle",
  inputs: [
    { name: "operator", type: "address", indexed: true },
    { name: "from", type: "address", indexed: true },
    { name: "to", type: "address", indexed: true },
    { name: "id", type: "uint256", indexed: false },
    { name: "value", type: "uint256", indexed: false },
  ],
});
const TransferBatch = ev({
  type: "event",
  name: "TransferBatch",
  inputs: [
    { name: "operator", type: "address", indexed: true },
    { name: "from", type: "address", indexed: true },
    { name: "to", type: "address", indexed: true },
    { name: "ids", type: "uint256[]", indexed: false },
    { name: "values", type: "uint256[]", indexed: false },
  ],
});
// TRWI (today's contract): retire.
const ImpactRetired = ev({
  type: "event",
  name: "ImpactRetired",
  inputs: [
    { name: "tokenId", type: "uint256", indexed: true },
    { name: "holder", type: "address", indexed: true },
    { name: "amount", type: "uint256", indexed: false },
    { name: "ivRetired", type: "uint256", indexed: false },
  ],
});
// TRWIV4 (revision 4): retire writes a contribution statement.
const ContributionStatement = ev({
  type: "event",
  name: "ContributionStatement",
  inputs: [
    { name: "statementId", type: "uint256", indexed: true },
    { name: "tokenId", type: "uint256", indexed: true },
    { name: "holder", type: "address", indexed: true },
    { name: "amount", type: "uint256", indexed: false },
    { name: "impactValue", type: "uint256", indexed: false },
    { name: "inNameOf", type: "string", indexed: false },
  ],
});
// RegenPrimarySale, first and second version.
const SoldV2 = ev({
  type: "event",
  name: "Sold",
  inputs: [
    { name: "tokenId", type: "uint256", indexed: true },
    { name: "buyer", type: "address", indexed: true },
    { name: "amount", type: "uint256", indexed: false },
    { name: "total", type: "uint256", indexed: false },
    { name: "currency", type: "address", indexed: false },
  ],
});
// RegenPrimarySaleV3 (revision 4).
const SoldV3 = ev({
  type: "event",
  name: "Sold",
  inputs: [
    { name: "tokenId", type: "uint256", indexed: true },
    { name: "payer", type: "address", indexed: true },
    { name: "recipient", type: "address", indexed: true },
    { name: "amount", type: "uint256", indexed: false },
    { name: "currency", type: "address", indexed: false },
    {
      name: "payout",
      type: "tuple",
      indexed: false,
      components: [
        { name: "total", type: "uint256" },
        { name: "creatorPaid", type: "uint256" },
        { name: "platformPaid", type: "uint256" },
        { name: "partnerPaid", type: "uint256" },
        { name: "beneficiary", type: "address" },
        { name: "partner", type: "address" },
      ],
    },
  ],
});

// RegenPrimarySale v2 pays the partner with its own event, just before Sold (revision 4 carries it inside Sold).
const PartnerPaid = ev({
  type: "event",
  name: "PartnerPaid",
  inputs: [
    { name: "tokenId", type: "uint256", indexed: true },
    { name: "partner", type: "address", indexed: true },
    { name: "amount", type: "uint256", indexed: false },
    { name: "currency", type: "address", indexed: false },
  ],
});

// TRWIV5 (generation 5): an impact marked withdrawn or reinstated. They carry the attestation UID, not our database id.
const ImpactWithdrawn = ev({
  type: "event",
  name: "ImpactWithdrawn",
  inputs: [
    { name: "easUID", type: "bytes32", indexed: true },
    { name: "tokenId", type: "uint256", indexed: true },
    { name: "by", type: "address", indexed: true },
    { name: "reasonURI", type: "string", indexed: false },
  ],
});
const ImpactReinstated = ev({
  type: "event",
  name: "ImpactReinstated",
  inputs: [
    { name: "easUID", type: "bytes32", indexed: true },
    { name: "tokenId", type: "uint256", indexed: true },
    { name: "by", type: "address", indexed: true },
  ],
});
const MARK_EVENTS = [ImpactWithdrawn, ImpactReinstated] as const;

const TOKEN_EVENTS = [TransferSingle, TransferBatch, ImpactRetired, ContributionStatement] as const;
const SALE_EVENTS = [SoldV2, SoldV3, PartnerPaid] as const;
export const RECORD_EVENTS = [...TOKEN_EVENTS, ...SALE_EVENTS, ...MARK_EVENTS] as const;
const PARTNER_PAID_TOPIC = toEventSelector(PartnerPaid);
export const RECORD_TOPICS: Hex[] = RECORD_EVENTS.map((e) => toEventSelector(e));

export interface RawLog {
  address: string;
  topics: readonly string[];
  data: string;
  blockNumber: bigint | number;
  transactionHash: string;
  logIndex: number;
  blockTime?: Date; // set when the network sends the block's time with the log
}

export type EventKind = "bought" | "transferred" | "retired";

/** One row of edition_events, before the block time is known. */
export interface DecodedEvent {
  chainId: number;
  contract: string;
  tokenContract: string;
  kind: EventKind;
  tokenId: string;
  amount: string;
  wallet: string | null;
  fromAddress: string | null;
  toAddress: string | null;
  payer: string | null;
  currency: string | null;
  totalPaid: string | null;
  partnerWallet: string | null; // bought only: the partner paid in this purchase
  partnerPaid: string | null; // bought only: its amount, "0" when the purchase had no partner share
  statementId: string | null;
  inNameOf: string | null;
  blockNumber: number;
  blockTime: Date | null; // null = the network did not send it; the job asks for the block
  txHash: string;
  logIndex: number;
  batchIndex: number;
}

const lc = (a: string) => a.toLowerCase();

interface Payment {
  logIndex: number;
  partner: string;
  amount: string;
}
const saleKey = (sale: string, tx: string, tokenId: bigint) => `${sale}:${lc(tx)}:${tokenId}`;

/** PartnerPaid logs of the known sale contracts, by sale, transaction and token, in the order they were emitted. */
function partnerPayments(byAddress: Map<string, RecordedContract>, logs: readonly RawLog[]): Map<string, Payment[]> {
  const out = new Map<string, Payment[]>();
  for (const log of logs) {
    const contract = byAddress.get(lc(log.address));
    if (contract?.role !== "sale" || log.topics[0] !== PARTNER_PAID_TOPIC) continue;
    try {
      const d = decodeEventLog({ abi: [PartnerPaid], topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex, strict: true });
      const key = saleKey(contract.address, log.transactionHash, d.args.tokenId);
      out.set(key, [...(out.get(key) ?? []), { logIndex: log.logIndex, partner: lc(d.args.partner), amount: d.args.amount.toString() }].sort((a, b) => a.logIndex - b.logIndex));
    } catch {
      continue;
    }
  }
  return out;
}

/** The last unused payment before `before`; it is then used, so two purchases in one transaction never share one. */
function takePayment(payments: Map<string, Payment[]>, key: string, before: number): Payment | undefined {
  const list = payments.get(key) ?? [];
  const i = list.map((p) => p.logIndex < before).lastIndexOf(true);
  return i < 0 ? undefined : list.splice(i, 1)[0];
}

/**
 * Turns raw logs into rows. A log from a contract the record does not know, an event the contract's role
 * does not emit, or a log that does not decode is skipped: it can never become a purchase.
 */
export function decodeLogs(chain: Pick<RecordedChain, "chainId" | "contracts">, logs: readonly RawLog[]): DecodedEvent[] {
  const byAddress = new Map<string, RecordedContract>(chain.contracts.map((c) => [c.address, c]));
  const out: DecodedEvent[] = [];
  const partnerLogs = partnerPayments(byAddress, logs);
  for (const log of logs) {
    const contract = byAddress.get(lc(log.address));
    if (!contract || !log.topics.length) continue;
    const base = {
      chainId: chain.chainId,
      contract: contract.address,
      tokenContract: contract.token,
      blockNumber: Number(log.blockNumber),
      blockTime: log.blockTime ?? null,
      txHash: lc(log.transactionHash),
      logIndex: log.logIndex,
      batchIndex: 0,
      wallet: null,
      fromAddress: null,
      toAddress: null,
      payer: null,
      currency: null,
      totalPaid: null,
      partnerWallet: null,
      partnerPaid: null,
      statementId: null,
      inNameOf: null,
    } satisfies Partial<DecodedEvent>;
    const topics = log.topics as [Hex, ...Hex[]];
    const data = log.data as Hex;
    try {
      if (contract.role === "token") {
        const d = decodeEventLog({ abi: TOKEN_EVENTS, topics, data, strict: true });
        if (d.eventName === "TransferSingle") {
          if (d.args.value === 0n) continue;
          out.push({ ...base, kind: "transferred", tokenId: d.args.id.toString(), amount: d.args.value.toString(), fromAddress: lc(d.args.from), toAddress: lc(d.args.to) });
        } else if (d.eventName === "TransferBatch") {
          if (d.args.ids.length !== d.args.values.length) continue;
          d.args.ids.forEach((id, i) => {
            if (d.args.values[i] === 0n) return;
            out.push({ ...base, batchIndex: i, kind: "transferred", tokenId: id.toString(), amount: d.args.values[i].toString(), fromAddress: lc(d.args.from), toAddress: lc(d.args.to) });
          });
        } else if (d.eventName === "ImpactRetired") {
          out.push({ ...base, kind: "retired", tokenId: d.args.tokenId.toString(), amount: d.args.amount.toString(), wallet: lc(d.args.holder) });
        } else {
          out.push({ ...base, kind: "retired", tokenId: d.args.tokenId.toString(), amount: d.args.amount.toString(), wallet: lc(d.args.holder), statementId: d.args.statementId.toString(), inNameOf: storable(d.args.inNameOf) });
        }
      } else {
        const d = decodeEventLog({ abi: SALE_EVENTS, topics, data, strict: true });
        if (d.eventName === "PartnerPaid") continue; // read by partnerPayments, joined to its Sold below
        if ("buyer" in d.args) {
          // The v2 sale: take the partner payment of the same token that stands before this Sold in its transaction.
          const paid = takePayment(partnerLogs, saleKey(contract.address, log.transactionHash, d.args.tokenId), log.logIndex);
          out.push({ ...base, kind: "bought", tokenId: d.args.tokenId.toString(), amount: d.args.amount.toString(), wallet: lc(d.args.buyer), payer: lc(d.args.buyer), currency: lc(d.args.currency), totalPaid: d.args.total.toString(), partnerWallet: paid?.partner ?? null, partnerPaid: paid?.amount ?? "0" });
        } else {
          const { partner, partnerPaid } = d.args.payout;
          out.push({ ...base, kind: "bought", tokenId: d.args.tokenId.toString(), amount: d.args.amount.toString(), wallet: lc(d.args.recipient), payer: lc(d.args.payer), currency: lc(d.args.currency), totalPaid: d.args.payout.total.toString(), partnerWallet: partnerPaid > 0n ? lc(partner) : null, partnerPaid: partnerPaid.toString() });
        }
      }
    } catch {
      continue;
    }
  }
  return out;
}

/**
 * A text anyone may write on the chain, as Postgres can keep it: it refuses the NUL character, and one such text would
 * stop the recorder at its block for good.
 */
export const storable = (text: string): string | null => text.replaceAll("\u0000", "\uFFFD") || null;

/**
 * A name anyone can write into a statement, for display: no control or text-direction characters. The two joiners stay
 * (U+200C, U+200D): Persian and Indic names and some emoji need them. A name of joiners alone is no name.
 */
export const plainName = (text: string | null): string | null => {
  const name = (text ?? "").replace(/(?![\u200C\u200D])[\p{Cc}\p{Cf}]/gu, "").trim();
  return name.replace(/[\u200C\u200D\s]/g, "") ? name : null;
};

/** One row of impact_marks, before the block time is known. */
export interface DecodedMark {
  chainId: number;
  tokenContract: string;
  easUid: string;
  kind: "withdrawn" | "reinstated";
  reasonUri: string | null;
  byAddress: string;
  blockNumber: number;
  blockTime: Date | null;
  txHash: string;
  logIndex: number;
}

/**
 * The withdrawn and reinstated marks of generation 5 token contracts. Only those contracts count: earlier
 * generations emit the same events, but their withdrawals go through the site and are already in the database.
 */
export function decodeMarks(chain: Pick<RecordedChain, "chainId" | "contracts">, logs: readonly RawLog[]): DecodedMark[] {
  const byAddress = new Map<string, RecordedContract>(chain.contracts.map((c) => [c.address, c]));
  const out: DecodedMark[] = [];
  for (const log of logs) {
    const contract = byAddress.get(lc(log.address));
    if (contract?.role !== "token" || contract.generation !== 5 || !log.topics.length) continue;
    try {
      const d = decodeEventLog({ abi: MARK_EVENTS, topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex, strict: true });
      out.push({
        chainId: chain.chainId,
        tokenContract: contract.address,
        easUid: lc(d.args.easUID),
        kind: d.eventName === "ImpactWithdrawn" ? "withdrawn" : "reinstated",
        reasonUri: d.eventName === "ImpactWithdrawn" ? storable(d.args.reasonURI) : null,
        byAddress: lc(d.args.by),
        blockNumber: Number(log.blockNumber),
        blockTime: log.blockTime ?? null,
        txHash: lc(log.transactionHash),
        logIndex: log.logIndex,
      });
    } catch {
      continue;
    }
  }
  return out;
}
