// The statement of a retirement straight from the chain, for the minutes before the purchase record job
// (every 60 s) has written it. Same trust rules as the job: only logs of contracts the record knows, only a
// successful transaction, decoded by the same function.
import { createPublicClient, defineChain } from "viem";
import { rpcTransport } from "../rpc";
import { recordedChain } from "./contracts";
import { decodeLogs, type DecodedEvent, type RawLog } from "./events";
import { publicRpcFor, rpcUrlFor } from "./sync";

export interface LiveReceipt {
  status: "success" | "reverted";
  logs: readonly RawLog[];
}
export interface LiveReader {
  receipt(hash: `0x${string}`): Promise<LiveReceipt | null>;
  blockTime(block: number): Promise<Date>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function liveReader(chainId: number): LiveReader {
  const url = rpcUrlFor(chainId);
  const chain = defineChain({ id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "native", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [url] } } });
  const client = createPublicClient({ chain, transport: rpcTransport(chainId, publicRpcFor(chainId), { timeout: 8_000, retryCount: 1 }) });
  return {
    // A node one block behind has not seen the receipt yet: ask a few times before saying "not found".
    async receipt(hash) {
      for (let i = 0; i < 4; i++) {
        try {
          const r = await client.getTransactionReceipt({ hash });
          return {
            status: r.status,
            logs: r.logs.map((l) => {
              // Celo sends the block's time with each log and may refuse the block itself; others send zero or nothing.
              const seconds = Number((l as { blockTimestamp?: string | bigint }).blockTimestamp ?? 0);
              return { address: l.address, topics: l.topics, data: l.data, blockNumber: l.blockNumber, transactionHash: l.transactionHash, logIndex: l.logIndex, blockTime: seconds > 0 ? new Date(seconds * 1000) : undefined };
            }),
          };
        } catch {
          if (i < 3) await sleep(600);
        }
      }
      return null;
    },
    blockTime: async (n) => new Date(Number((await client.getBlock({ blockNumber: BigInt(n) })).timestamp) * 1000),
  };
}

const recent = new Map<string, number>(); // transactions the chain did not know a moment ago: do not ask again for 10 s
const REPEAT_MS = 10_000;

/** The retirement rows of one transaction, read from the chain. Empty when the transaction is unknown, failed or retired nothing. */
export async function retirementFromChain(chainId: number, tx: string, reader?: LiveReader): Promise<DecodedEvent[]> {
  const chain = recordedChain(chainId);
  if (!chain || !/^0x[0-9a-fA-F]{64}$/.test(tx)) return [];
  const key = `${chainId}:${tx.toLowerCase()}`;
  if (!reader) {
    const last = recent.get(key);
    if (last && Date.now() - last < REPEAT_MS) return [];
    if (recent.size > 500) recent.clear();
  }
  try {
    const r = reader ?? liveReader(chainId);
    const receipt = await r.receipt(tx as `0x${string}`);
    const rows = receipt && receipt.status === "success" ? decodeLogs(chain, receipt.logs.filter((l) => l.transactionHash.toLowerCase() === tx.toLowerCase())).filter((e) => e.kind === "retired") : [];
    if (!rows.length) {
      recent.set(key, Date.now());
      return [];
    }
    const time = rows[0].blockTime ?? (await r.blockTime(rows[0].blockNumber));
    return rows.map((e) => ({ ...e, blockTime: e.blockTime ?? time }));
  } catch {
    recent.set(key, Date.now());
    return [];
  }
}
