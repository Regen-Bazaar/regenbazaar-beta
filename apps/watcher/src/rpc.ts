import type { ChainConfig, Env } from "./config.ts";
import { GET_ATTESTATION, decodeClaim, isHex, type Claim, type RawLog } from "./events.ts";

export type Fetch = typeof fetch;
const TIMEOUT_MS = 8000;
const verified = new Set<string>(); // "<chainId>:<urlIndex>" whose eth_chainId was proven in this isolate

export const resetVerified = () => verified.clear(); // tests only

/** Node urls for a chain: secrets first (they may carry a key and are never logged), public ones after. */
export function rpcUrls(env: Env, c: ChainConfig): string[] {
  const urls: string[] = [];
  for (const k of [`RPC_URL_${c.chainId}`, `RPC_FALLBACK_URL_${c.chainId}`]) {
    const v = env[k];
    if (typeof v === "string" && /^https:\/\//.test(v)) urls.push(v);
  }
  for (const u of c.rpc) if (!urls.includes(u)) urls.push(u);
  return urls;
}

async function call(f: Fetch, url: string, method: string, params: unknown[]): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error("node unreachable"); // the original message may contain the url
  }
  if (!res.ok) throw new Error(`node answered ${res.status}`);
  let j: { result?: unknown; error?: { message?: string } };
  try {
    j = (await res.json()) as typeof j;
  } catch {
    throw new Error("node answer is not JSON");
  }
  if (j.error) throw new Error(`node error: ${String(j.error.message ?? "").slice(0, 80)}`);
  if (j.result === undefined) throw new Error("node answer has no result");
  return j.result;
}

/** Ask the first node that answers on the right chain; the second one takes over when the first fails. */
export async function rpc(f: Fetch, env: Env, c: ChainConfig, method: string, params: unknown[], pin?: number): Promise<unknown> {
  const urls = rpcUrls(env, c);
  let last = "no node configured";
  for (let i = pin ?? 0; i < (pin === undefined ? urls.length : pin + 1); i++) {
    try {
      const tag = `${c.chainId}:${urls[i]}`;
      if (!verified.has(tag)) {
        const id = await call(f, urls[i], "eth_chainId", []);
        if (typeof id !== "string" || parseInt(id, 16) !== c.chainId) throw new Error("node is on another chain");
        verified.add(tag);
      }
      return await call(f, urls[i], method, params);
    } catch (e) {
      last = `node ${i + 1}: ${(e as Error).message}`;
    }
  }
  throw new Error(last);
}

export async function blockNumber(f: Fetch, env: Env, c: ChainConfig, pin?: number): Promise<number> {
  const r = await rpc(f, env, c, "eth_blockNumber", [], pin);
  if (!isHex(r)) throw new Error("bad block number");
  return parseInt(r, 16);
}

export async function getLogs(f: Fetch, env: Env, c: ChainConfig, filter: Record<string, unknown>, pin?: number): Promise<RawLog[]> {
  const r = await rpc(f, env, c, "eth_getLogs", [filter], pin);
  if (!Array.isArray(r)) throw new Error("bad logs answer");
  return r.filter(
    (l): l is RawLog =>
      !!l && isHex(l.address, 20) && Array.isArray(l.topics) && l.topics.every((t: unknown) => isHex(t, 32)) && isHex(l.data) &&
      isHex(l.blockNumber) && isHex(l.transactionHash, 32) && isHex(l.logIndex),
  );
}

export async function blockTime(f: Fetch, env: Env, c: ChainConfig, block: number, pin?: number): Promise<number> {
  const r = (await rpc(f, env, c, "eth_getBlockByNumber", ["0x" + block.toString(16), false], pin)) as { timestamp?: string } | null;
  if (!r || !isHex(r.timestamp)) throw new Error("bad block");
  return parseInt(r.timestamp, 16);
}

/** The record as the chain holds it. Throws when no node answers; null = not a record we can read. */
export async function readClaim(f: Fetch, env: Env, c: ChainConfig, uid: string, pin?: number): Promise<Claim | null> {
  const r = await rpc(f, env, c, "eth_call", [{ to: c.eas, data: GET_ATTESTATION + uid.slice(2) }, "latest"], pin);
  return isHex(r) ? decodeClaim(r, c.schemaUID) : null;
}

export async function balanceOf(f: Fetch, env: Env, c: ChainConfig, address: string): Promise<bigint> {
  const r = await rpc(f, env, c, "eth_getBalance", [address, "latest"]);
  if (!isHex(r)) throw new Error("bad balance");
  return BigInt(r);
}
