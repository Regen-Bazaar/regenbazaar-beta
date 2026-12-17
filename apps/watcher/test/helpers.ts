import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, keccak256, parseAbi, parseAbiItem, parseAbiParameters, toBytes, type AbiEvent } from "viem";
import { CONFIG, type Env, type WatcherConfig } from "../src/config.ts";
import type { RawLog } from "../src/events.ts";
import { resetVerified } from "../src/rpc.ts";
import type { Deps } from "../src/run.ts";

export const CHAIN = CONFIG.chains[0];
export const TOKEN = CHAIN.contracts[0].address;
export const SALE = CHAIN.contracts[1].address;
export const TIMELOCK = CHAIN.contracts[3].address;
export const PAUL = "111";
export const ANASTASIA = "222";
export const TOKEN_SECRET = "123456:SECRET-BOT-TOKEN";

export const cfg: WatcherConfig = {
  ...CONFIG,
  site: "https://site.test",
  chains: [{ ...CHAIN, rpc: ["https://rpc1.test", "https://rpc2.test"], maxRange: 100, maxChunks: 3, confirmations: 2 }],
};

export class FakeKV {
  m = new Map<string, string>();
  writes = 0;
  async get(k: string) { return this.m.get(k) ?? null; }
  async put(k: string, v: string) { this.writes++; this.m.set(k, v); }
  async delete(k: string) { this.m.delete(k); }
}

const abi = (sig: string) => parseAbiItem(`event ${sig}`) as AbiEvent;
export const EV = {
  Attested: abi("Attested(address indexed recipient, address indexed attester, bytes32 uid, bytes32 indexed schemaUID)"),
  Paused: abi("Paused(address account)"),
  Unpaused: abi("Unpaused(address account)"),
  RoleGranted: abi("RoleGranted(bytes32 indexed role, address indexed account, address indexed sender)"),
  RoleRevoked: abi("RoleRevoked(bytes32 indexed role, address indexed account, address indexed sender)"),
  CallScheduled: abi("CallScheduled(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data, bytes32 predecessor, uint256 delay)"),
  CallExecuted: abi("CallExecuted(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data)"),
  Cancelled: abi("Cancelled(bytes32 indexed id)"),
  MinDelayChange: abi("MinDelayChange(uint256 oldDuration, uint256 newDuration)"),
  ImpactWithdrawn: abi("ImpactWithdrawn(bytes32 indexed easUID, uint256 indexed tokenId, address indexed by, string reasonURI)"),
  ImpactReinstated: abi("ImpactReinstated(bytes32 indexed easUID, uint256 indexed tokenId, address indexed by)"),
  Upgraded: abi("Upgraded(address indexed implementation)"),
  FeeRecipientUpdated: abi("FeeRecipientUpdated(address feeRecipient)"),
  CurrencyAllowed: abi("CurrencyAllowed(address indexed currency, bool allowed)"),
  AddedOwner: abi("AddedOwner(address indexed owner)"),
  AddedOwnerOld: abi("AddedOwner(address owner)"),
  ChangedThreshold: abi("ChangedThreshold(uint256 threshold)"),
  Sold: parseAbi([
    "event Sold(uint256 indexed tokenId, address indexed payer, address indexed recipient, uint256 amount, address currency, Payout payout)",
    "struct Payout { uint256 total; uint256 creatorPaid; uint256 platformPaid; uint256 partnerPaid; address beneficiary; address partner; }",
  ])[0] as AbiEvent,
};

export function mkLog(address: string, ev: AbiEvent, args: Record<string, unknown>, block: number, logIndex = 0, tx?: string): RawLog {
  const topics = encodeEventTopics({ abi: [ev], eventName: ev.name, args: args as never }) as string[];
  const data = encodeAbiParameters(ev.inputs.filter((i) => !("indexed" in i && i.indexed)), ev.inputs.filter((i) => !("indexed" in i && i.indexed)).map((i) => args[i.name!] as never));
  return {
    address,
    topics,
    data,
    blockNumber: "0x" + block.toString(16),
    transactionHash: tx ?? keccak256(toBytes(`${ev.name}:${block}:${logIndex}`)),
    logIndex: "0x" + logIndex.toString(16),
  };
}

/** getAttestation(uid) as EAS answers it, with a generation 5 claim (or a revision 4 one, without sale terms). */
export function attestation(uid: string, c: { creator: string; iv: bigint; proof?: number; partner?: string; editions?: bigint; min?: bigint }, gen5 = true, schema: string = CHAIN.schemaUID): string {
  const first = [c.creator, c.iv, "ipfs://metadata", c.proof ?? 3, "v0.2", ADDR(5), c.partner ?? ADDR(0), true];
  const v2 = "address, uint256, string, uint8, string, address, address, bool";
  const data = gen5
    ? encodeAbiParameters(parseAbiParameters(`${v2}, uint256, uint256, uint96, uint96, uint96, uint96`), [...first, c.editions ?? 100n, c.min ?? 5_000_000n, 0n, 500n, 250n, 0n] as never)
    : encodeAbiParameters(parseAbiParameters(v2), first as never);
  return encodeAbiParameters(parseAbiParameters("(bytes32, bytes32, uint64, uint64, uint64, bytes32, address, address, bool, bytes)"), [
    [uid, schema, 1n, 0n, 0n, "0x" + "0".repeat(64), c.creator, ADDR(2), false, data],
  ] as never);
}

export const hash = (s: string) => keccak256(toBytes(s));
export const ADDR = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as `0x${string}`;
export const grantCall = (role: string, account: string) =>
  encodeFunctionData({ abi: [{ type: "function", name: "grantRole", inputs: [{ type: "bytes32" }, { type: "address" }], outputs: [], stateMutability: "nonpayable" }], args: [role as never, account as never] });

export interface Listing { listed: boolean; siteMade?: boolean; submissionId?: string; onSaleFrom?: string }

/** Fake world: two nodes, the Telegram API, the site and DNS. */
export class World {
  head = 1000;
  logs: RawLog[] = [];
  node: Record<string, "ok" | "fail" | "wrongchain"> = { "https://rpc1.test": "ok", "https://rpc2.test": "ok" };
  balances = new Map<string, bigint>();
  blockTs = 1_799_982_000;
  site: "ok" | "down" = "ok";
  listings = new Map<string, Listing>();
  claims = new Map<string, string>(); // uid -> what getAttestation answers
  callsFail = false;
  recorderAge: number | null = 30;
  ns: string[] = ["james.ns.cloudflare.com.", "tara.ns.cloudflare.com."];
  telegram: "ok" | "fail" = "ok";
  blockedChats = new Set<string>();
  lag: Record<string, number> = {}; // blocks a node is behind
  sends: { chat: string; text: string; markup?: unknown }[] = [];
  edits: unknown[] = [];
  logRequests: { from: number; to: number; url: string }[] = [];
  calls: string[] = [];
  now = 1_799_982_000_000; // 03:00 UTC, before the daily message
  private msgId = 100;
  constructor() { resetVerified(); }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    this.calls.push(url);
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://api.telegram.org/")) {
      if (this.telegram === "fail") return json({ ok: false }, 500);
      const body = JSON.parse(String(init?.body ?? "{}"));
      const method = url.split("/").pop()!;
      if (method === "sendMessage" && this.blockedChats.has(String(body.chat_id))) return json({ ok: false }, 403);
      if (method === "sendMessage") {
        this.sends.push({ chat: String(body.chat_id), text: body.text, markup: body.reply_markup });
        return json({ ok: true, result: { message_id: ++this.msgId } });
      }
      this.edits.push({ method, body });
      return json({ ok: true, result: true });
    }
    if (url.startsWith("https://site.test/api/watch/status")) {
      if (this.site === "down") return json({}, 502);
      return json({ recorder: [{ chainId: CHAIN.chainId, ageSec: this.recorderAge }] });
    }
    if (url.startsWith("https://site.test/api/watch/listing")) {
      if (this.site === "down") return json({}, 502);
      const uid = new URL(url).searchParams.get("uid")!.toLowerCase();
      return json(this.listings.get(uid) ?? { listed: false, siteMade: false });
    }
    if (url.startsWith("https://cloudflare-dns.com/")) return json({ Answer: this.ns.map((d) => ({ type: 2, data: d })) });
    if (url.startsWith("https://rpc")) {
      const mode = this.node[url];
      if (mode === "fail") throw new Error(`boom at ${url}`);
      const { method, params } = JSON.parse(String(init?.body));
      const ok = (result: unknown) => json({ jsonrpc: "2.0", id: 1, result });
      if (method === "eth_chainId") return ok(mode === "wrongchain" ? "0x1" : "0x" + CHAIN.chainId.toString(16));
      if (method === "eth_blockNumber") return ok("0x" + (this.head - (this.lag[url] ?? 0)).toString(16));
      if (method === "eth_call") {
        if (this.callsFail) return json({}, 503);
        return ok(this.claims.get("0x" + params[0].data.slice(10).toLowerCase()) ?? "0x");
      }
      if (method === "eth_getBalance") return ok("0x" + (this.balances.get(params[0].toLowerCase()) ?? 10n ** 18n).toString(16));
      if (method === "eth_getBlockByNumber") return ok({ timestamp: "0x" + this.blockTs.toString(16) });
      if (method === "eth_getLogs") {
        const f = params[0];
        const from = parseInt(f.fromBlock, 16), to = parseInt(f.toBlock, 16);
        this.logRequests.push({ from, to, url });
        const addrs = (Array.isArray(f.address) ? f.address : [f.address]).map((a: string) => a.toLowerCase());
        const out = this.logs.filter((l) => {
          const b = parseInt(l.blockNumber, 16);
          if (b < from || b > to || b > this.head - (this.lag[url] ?? 0) || !addrs.includes(l.address.toLowerCase())) return false;
          return (f.topics as (string | string[] | null)[]).every((t, i) => t === null || (Array.isArray(t) ? t : [t]).map((x) => x.toLowerCase()).includes(l.topics[i]?.toLowerCase()));
        });
        return ok(out);
      }
    }
    return json({}, 404);
  };

  deps = (): Deps => ({ fetch: this.fetch as typeof fetch, now: () => this.now });
  texts = () => this.sends.map((s) => s.text);
  textsTo = (chat: string) => this.sends.filter((s) => s.chat === chat).map((s) => s.text);
  advance(sec: number, blocks = 0) { this.now += sec * 1000; this.head += blocks; this.blockTs += sec; }
}

export function mkEnv(kv = new FakeKV(), extra: Record<string, unknown> = {}): Env & { STATE: FakeKV } {
  return {
    STATE: kv as never,
    TELEGRAM_BOT_TOKEN: TOKEN_SECRET,
    TELEGRAM_CHAT_IDS: `${PAUL},${ANASTASIA}`,
    TELEGRAM_WEBHOOK_SECRET: "hook-secret",
    START_BLOCKS: JSON.stringify({ [CHAIN.chainId]: 990 }),
    ...extra,
  } as never;
}
