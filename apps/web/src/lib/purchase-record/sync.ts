// Purchase record job (gamification v1, section 3 of the architecture). Reads edition events from the sale and
// token contracts of every network into edition_events, then recalculates holdings from that table. It only
// reads the chain and writes its own three tables. Safe to run twice, at the same time, or after a gap:
// an event is stored once (unique key), holdings are sums over the stored events (order does not matter),
// and the last block read moves forward only together with the events of that range.
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { createPublicClient, defineChain } from "viem";
import { editionEvents, recordCursors, holdings, impactMarks } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { rpcTransport, rpcUrls } from "../rpc";
import { RECORDED_CHAINS, type RecordedChain } from "./contracts";
import { decodeLogs, decodeMarks, RECORD_EVENTS, type RawLog } from "./events";

const ZERO = "0x0000000000000000000000000000000000000000";
const MIN_RANGE = 1_000;
const RECORD_LOCK = 20261128; // first key of the job's advisory lock; the second is the chain id

/** What the job needs from a network. The live one is makeChainReader; tests pass a fake. */
export interface ChainReader {
  chainId(): Promise<number>;
  blockNumber(): Promise<number>;
  logs(addresses: string[], fromBlock: number, toBlock: number): Promise<RawLog[]>;
  blockTime(blockNumber: number): Promise<Date>;
}

export interface SyncOptions {
  deadline?: number; // Date.now() value after which the run stops between ranges; progress so far is kept
  retryDelayMs?: number;
}

export interface ChainSyncResult {
  chainId: number;
  head: number | null;
  readTo: number | null; // every contract is read up to this block
  inserted: number; // new rows in edition_events
  seen: number; // events read from the chain, already stored ones included
  requests: number;
  caughtUp: boolean;
  error?: string;
}

const DEFAULT_RPC: Record<number, string> = {
  421614: "https://sepolia-rollup.arbitrum.io/rpc",
  46630: "https://rpc.testnet.chain.robinhood.com",
  11142220: "https://forno.celo-sepolia.celo-testnet.org",
};

/** The network's public node, or undefined. */
export const publicRpcFor = (chainId: number): string | undefined => DEFAULT_RPC[chainId];

/** The first connection of a network: its provider (RPC_URL_<chainId>), else its public one. A second provider (RPC_FALLBACK_URL_<chainId>) is used by makeChainReader when the first fails. */
export function rpcUrlFor(chainId: number): string {
  const url = rpcUrls(chainId, DEFAULT_RPC[chainId])[0];
  if (!url) throw new Error(`no network connection configured for chain ${chainId}`);
  return url;
}

export function makeChainReader(chainId: number): ChainReader {
  const chain = defineChain({ id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "native", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [rpcUrlFor(chainId)] } } });
  const client = createPublicClient({ chain, transport: rpcTransport(chainId, DEFAULT_RPC[chainId], { timeout: 30_000, retryCount: 2 }) });
  return {
    chainId: () => client.getChainId(),
    blockNumber: async () => Number(await client.getBlockNumber()),
    logs: async (addresses, fromBlock, toBlock) => {
      const logs = await client.getLogs({ address: addresses as `0x${string}`[], events: RECORD_EVENTS, fromBlock: BigInt(fromBlock), toBlock: BigInt(toBlock) });
      return logs.map((l) => {
        // Celo sends the block's time with each log and does not serve old blocks; the other two send zero.
        const seconds = Number((l as { blockTimestamp?: string | bigint }).blockTimestamp ?? 0);
        return { address: l.address, topics: l.topics, data: l.data, blockNumber: l.blockNumber, transactionHash: l.transactionHash, logIndex: l.logIndex, blockTime: seconds > 0 ? new Date(seconds * 1000) : undefined };
      });
    },
    blockTime: async (n) => new Date(Number((await client.getBlock({ blockNumber: BigInt(n) })).timestamp) * 1000),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Recalculates holdings of one network from edition_events: held = editions received minus editions sent
 * (mint and burn included), retired = editions retired. A row is rewritten only when its numbers change.
 */
export async function recomputeHoldings(db: Pick<DB, "execute">, chainId: number): Promise<void> {
  await db.execute(sql`
    INSERT INTO holdings (chain_id, token_contract, token_id, wallet, editions_held, editions_retired, updated_at)
    SELECT chain_id, token_contract, token_id, wallet, SUM(held), SUM(retired), now()
    FROM (
      SELECT chain_id, token_contract, token_id, to_address AS wallet, amount AS held, 0::numeric AS retired
        FROM edition_events WHERE chain_id = ${chainId} AND kind = 'transferred' AND to_address <> ${ZERO}
      UNION ALL
      SELECT chain_id, token_contract, token_id, from_address AS wallet, -amount AS held, 0::numeric AS retired
        FROM edition_events WHERE chain_id = ${chainId} AND kind = 'transferred' AND from_address <> ${ZERO}
      UNION ALL
      SELECT chain_id, token_contract, token_id, wallet, 0::numeric AS held, amount AS retired
        FROM edition_events WHERE chain_id = ${chainId} AND kind = 'retired' AND wallet IS NOT NULL
    ) moves
    GROUP BY chain_id, token_contract, token_id, wallet
    ON CONFLICT (chain_id, token_contract, token_id, wallet) DO UPDATE
      SET editions_held = EXCLUDED.editions_held, editions_retired = EXCLUDED.editions_retired, updated_at = now()
      WHERE holdings.editions_held <> EXCLUDED.editions_held OR holdings.editions_retired <> EXCLUDED.editions_retired
  `);
}

/**
 * Generation 5 listings follow the token contract's latest mark for their attestation: marked withdrawn on the chain =
 * withdrawn here (a stop made by the Safe never touches our database first), reinstated = on sale again. A listing the
 * site already withdrew keeps its own time and reason. One impact sells from one record: the newest one not withdrawn,
 * which is also the one its page shows, in whatever order the marks arrive. A reinstated record stays off sale while a
 * newer one stands, and takes older ones off sale. Idempotent: the state comes from the latest stored mark.
 */
export async function applyMarks(db: Pick<DB, "execute">, chainId: number, uids: string[]): Promise<void> {
  if (!uids.length) return;
  const list = sql.join(uids.map((u) => sql`${u}`), sql`, `);
  await db.execute(sql`
    WITH latest AS (
      SELECT DISTINCT ON (eas_uid) eas_uid, kind, reason_uri, block_time
        FROM impact_marks WHERE chain_id = ${chainId} AND eas_uid IN (${list})
        ORDER BY eas_uid, block_number DESC, log_index DESC
    )
    UPDATE listings l
       SET withdrawn_at = latest.block_time,
           withdrawn_reason = COALESCE(latest.reason_uri, 'marked withdrawn on the chain'),
           active = false, paused_by_creator_at = NULL, paused_by_request_at = NULL
      FROM latest
     WHERE l.chain_id = ${chainId} AND lower(l.eas_uid) = latest.eas_uid AND l.contract_generation = 5
       AND latest.kind = 'withdrawn' AND l.withdrawn_at IS NULL
  `);
  await db.execute(sql`
    WITH latest AS (
      SELECT DISTINCT ON (eas_uid) eas_uid, kind
        FROM impact_marks WHERE chain_id = ${chainId} AND eas_uid IN (${list})
        ORDER BY eas_uid, block_number DESC, log_index DESC
    )
    UPDATE listings l
       SET withdrawn_at = NULL, withdrawn_reason = NULL,
           active = NOT EXISTS (
             SELECT 1 FROM listings newer
              WHERE newer.submission_id = l.submission_id AND (newer.created_at, newer.id) > (l.created_at, l.id)
                AND (newer.withdrawn_at IS NULL
                  -- reinstated in this same step
                  OR (newer.chain_id = l.chain_id AND EXISTS (SELECT 1 FROM latest o WHERE o.eas_uid = lower(newer.eas_uid) AND o.kind = 'reinstated')))
           )
      FROM latest
     WHERE l.chain_id = ${chainId} AND lower(l.eas_uid) = latest.eas_uid AND l.contract_generation = 5
       AND latest.kind = 'reinstated' AND l.withdrawn_at IS NOT NULL
  `);
  // The pause stamps go too, or the creator's Resume would put the older record back on sale.
  await db.execute(sql`
    WITH latest AS (
      SELECT DISTINCT ON (eas_uid) eas_uid, kind
        FROM impact_marks WHERE chain_id = ${chainId} AND eas_uid IN (${list})
        ORDER BY eas_uid, block_number DESC, log_index DESC
    )
    UPDATE listings older
       SET active = false, paused_by_creator_at = NULL, paused_by_request_at = NULL
      FROM latest, listings newer
     WHERE newer.chain_id = ${chainId} AND lower(newer.eas_uid) = latest.eas_uid AND newer.contract_generation = 5
       AND latest.kind = 'reinstated' AND newer.withdrawn_at IS NULL
       AND older.submission_id = newer.submission_id AND older.chain_id = newer.chain_id AND older.contract_generation = 5
       AND (older.created_at, older.id) < (newer.created_at, newer.id) AND older.withdrawn_at IS NULL
  `);
}

/** Reads one network forward from where the job stopped. Never throws: a failure is returned in `error`. */
export async function syncChain(db: DB, chain: RecordedChain, reader: ChainReader, opts: SyncOptions = {}): Promise<ChainSyncResult> {
  const result: ChainSyncResult = { chainId: chain.chainId, head: null, readTo: null, inserted: 0, seen: 0, requests: 0, caughtUp: false };
  const addresses = chain.contracts.map((c) => c.address);
  const blockTimes = new Map<number, Date>();
  try {
    // A connection that points at another network would answer "no events" and the job would skip real ones.
    const connected = await reader.chainId();
    if (connected !== chain.chainId) throw new Error(`the connection for chain ${chain.chainId} answers as chain ${connected}`);
    const head = await reader.blockNumber();
    result.head = head;
    const safe = head - chain.confirmations;
    // A contract the job has never read starts just before its own first block.
    await db
      .insert(recordCursors)
      .values(chain.contracts.map((c) => ({ chainId: chain.chainId, contract: c.address, lastBlock: c.startBlock - 1 })))
      .onConflictDoNothing();

    let range = chain.maxRange;
    for (;;) {
      const cursors = await db
        .select({ contract: recordCursors.contract, lastBlock: recordCursors.lastBlock })
        .from(recordCursors)
        .where(and(eq(recordCursors.chainId, chain.chainId), inArray(recordCursors.contract, addresses)));
      const lowest = Math.min(...cursors.map((c) => c.lastBlock));
      result.readTo = lowest;
      if (lowest >= safe) {
        result.caughtUp = true;
        break;
      }
      if (opts.deadline && Date.now() > opts.deadline) break;

      // Contracts that stopped at the same block are read together, up to where the next ones stopped.
      const group = cursors.filter((c) => c.lastBlock === lowest).map((c) => c.contract);
      const nextStop = Math.min(...cursors.filter((c) => c.lastBlock > lowest).map((c) => c.lastBlock), Infinity);
      const from = lowest + 1;
      const to = Math.min(safe, from + range - 1, nextStop);

      let logs: RawLog[];
      try {
        result.requests += 1;
        logs = await reader.logs(group, from, to);
      } catch (e) {
        // Networks answer a limited range (and sometimes fail): try half the range before giving up.
        if (range <= MIN_RANGE) throw e;
        range = Math.max(MIN_RANGE, Math.floor(range / 2));
        await sleep(opts.retryDelayMs ?? 500);
        continue;
      }

      const decoded = decodeLogs(chain, logs).filter((e) => group.includes(e.contract) && e.blockNumber >= from && e.blockNumber <= to);
      for (const e of decoded) {
        if (!blockTimes.has(e.blockNumber)) blockTimes.set(e.blockNumber, e.blockTime ?? (await reader.blockTime(e.blockNumber)));
      }
      const marks = decodeMarks(chain, logs).filter((m) => group.includes(m.tokenContract) && m.blockNumber >= from && m.blockNumber <= to);
      for (const m of marks) {
        if (!blockTimes.has(m.blockNumber)) blockTimes.set(m.blockNumber, m.blockTime ?? (await reader.blockTime(m.blockNumber)));
      }
      const markRows = marks.map((m) => ({ ...m, blockTime: blockTimes.get(m.blockNumber)! }));
      const rows = decoded.map((e) => ({ ...e, blockTime: blockTimes.get(e.blockNumber)! }));
      range = Math.min(chain.maxRange, range * 2); // a range that was cut after a failure grows back
      result.seen += rows.length;

      const inserted = await db.transaction(async (tx) => {
        // One writer per network at a time, so holdings are always recalculated from every stored event.
        await tx.execute(sql`select pg_advisory_xact_lock(${RECORD_LOCK}, ${chain.chainId})`);
        let n = 0;
        for (let i = 0; i < rows.length; i += 500) {
          const added = await tx.insert(editionEvents).values(rows.slice(i, i + 500)).onConflictDoNothing().returning({ id: editionEvents.id });
          n += added.length;
        }
        for (let i = 0; i < markRows.length; i += 500) {
          await tx.insert(impactMarks).values(markRows.slice(i, i + 500)).onConflictDoNothing();
        }
        if (markRows.length) await applyMarks(tx, chain.chainId, markRows.map((m) => m.easUid));
        // Moves only from the block this run started at: a second runner that got there first changes nothing.
        await tx
          .update(recordCursors)
          .set({ lastBlock: to, updatedAt: new Date() })
          .where(and(eq(recordCursors.chainId, chain.chainId), inArray(recordCursors.contract, group), eq(recordCursors.lastBlock, lowest)));
        if (n > 0) await recomputeHoldings(tx, chain.chainId);
        return n;
      });
      result.inserted += inserted;
    }
    await fillPartnerShares(db, chain, reader, opts);
  } catch (e) {
    result.error = e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300);
  }
  return result;
}

const FILL_BLOCKS = 25; // blocks read again per run

/**
 * Purchases recorded before the record kept the partner's share (partner_paid is null) are read again from their
 * block and completed, a few per run, until none is left. Only these two columns are written. A block that cannot
 * be read does not stop the others, and the order is random so such blocks never hold back the rest.
 */
export async function fillPartnerShares(db: DB, chain: RecordedChain, reader: ChainReader, opts: SyncOptions = {}): Promise<number> {
  const unread = and(eq(editionEvents.chainId, chain.chainId), eq(editionEvents.kind, "bought"), isNull(editionEvents.partnerPaid));
  const blocks = await db.select({ block: editionEvents.blockNumber }).from(editionEvents).where(unread).groupBy(editionEvents.blockNumber).orderBy(sql`random()`).limit(FILL_BLOCKS);
  const sales = chain.contracts.filter((c) => c.role === "sale").map((c) => c.address);
  let filled = 0;
  let failure: unknown;
  for (const { block } of blocks) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    let logs: RawLog[];
    try {
      logs = await reader.logs(sales, block, block);
    } catch (e) {
      failure = e;
      continue;
    }
    for (const e of decodeLogs(chain, logs)) {
      if (e.kind !== "bought") continue;
      const done = await db
        .update(editionEvents)
        .set({ partnerWallet: e.partnerWallet, partnerPaid: e.partnerPaid })
        .where(and(unread, eq(editionEvents.txHash, e.txHash), eq(editionEvents.logIndex, e.logIndex)))
        .returning({ id: editionEvents.id });
      filled += done.length;
    }
  }
  if (failure) throw failure; // reported by the run, after every other block was tried
  return filled;
}

/** One run over every network. A network that fails does not stop the others. */
export async function syncAll(db: DB, opts: SyncOptions & { readerFor?: (chainId: number) => ChainReader; chains?: RecordedChain[] } = {}): Promise<ChainSyncResult[]> {
  const readerFor = opts.readerFor ?? makeChainReader;
  const out: ChainSyncResult[] = [];
  for (const chain of opts.chains ?? RECORDED_CHAINS) {
    let reader: ChainReader;
    try {
      reader = readerFor(chain.chainId);
    } catch (e) {
      out.push({ chainId: chain.chainId, head: null, readTo: null, inserted: 0, seen: 0, requests: 0, caughtUp: false, error: String(e).slice(0, 300) });
      continue;
    }
    out.push(await syncChain(db, chain, reader, opts));
  }
  return out;
}

/**
 * Empties the three tables of the record. They hold nothing but what was read from the chain, so the next
 * sync rebuilds them in full. Used by the rebuild command only.
 */
export async function clearRecord(db: DB): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(holdings);
    await tx.delete(impactMarks);
    await tx.delete(editionEvents);
    await tx.delete(recordCursors);
  });
}
