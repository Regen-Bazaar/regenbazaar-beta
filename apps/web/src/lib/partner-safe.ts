// The check of a shared payout wallet (Safe): on every network where the partner sells, the address must have code
// and the person's sign-in wallet must be one of its owners. A network that does not answer is never "accepted".
import { and, eq, isNotNull } from "drizzle-orm";
import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, createPublicClient, http, parseAbi, getAddress, isAddress } from "viem";
import { listings } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { enabledNetworks, networkByChainId, type Network } from "./networks";

const OWNERS_ABI = parseAbi(["function getOwners() view returns (address[])"]);
type Hex = `0x${string}`;

export interface ChainProbe {
  hasCode(net: Network, address: string): Promise<boolean>;
  /** The owners of the Safe at this address, or null when the contract there is not a Safe. Throws if unanswered. */
  owners(net: Network, address: string): Promise<string[] | null>;
}

const client = (net: Network) => createPublicClient({ chain: net.chain, transport: http(undefined, { timeout: 10_000, retryCount: 1 }) });

const live: ChainProbe = {
  hasCode: async (net, address) => {
    const code = await client(net).getCode({ address: address as Hex });
    // 0xef0100…: an ordinary wallet that delegates to a smart account (EIP-7702). Its key still signs.
    return !!code && code !== "0x" && !code.toLowerCase().startsWith("0xef0100");
  },
  owners: async (net, address) => {
    try {
      return [...(await client(net).readContract({ address: address as Hex, abi: OWNERS_ABI, functionName: "getOwners" }))];
    } catch (e) {
      const refused = e instanceof BaseError && e.walk((c) => c instanceof ContractFunctionRevertedError || c instanceof ContractFunctionZeroDataError);
      if (refused) return null;
      throw e;
    }
  },
};

/** Replaced by tests; the site always reads the chain. */
export const probe: { current: ChainProbe } = { current: live };

/** Where this partner's impacts are sold: the networks of its listings, or, before the first one, every network. */
export async function saleNetworks(db: DB, partnerId: string): Promise<Network[]> {
  const rows = await db.selectDistinct({ chainId: listings.chainId }).from(listings).where(and(eq(listings.partnerId, partnerId), isNotNull(listings.chainId)));
  const own = rows.map((r) => networkByChainId(r.chainId)).filter((n): n is Network => !!n);
  return own.length ? own : enabledNetworks();
}

/** Whether there is a contract at this address on any sale network. Throws when none says so and one did not answer. */
export async function isContract(address: string, networks: Network[]): Promise<boolean> {
  const answers = await Promise.allSettled(networks.map((n) => probe.current.hasCode(n, address)));
  if (answers.some((a) => a.status === "fulfilled" && a.value)) return true;
  if (answers.some((a) => a.status === "rejected")) throw new Error("a network did not answer");
  return false;
}

export type SafeCheck =
  | { ok: true; networks: string[]; owners: number }
  | { ok: false; reason: "no_safe" | "not_owner" | "unanswered"; network: string };

export async function checkSafe(address: string, owner: string, networks: Network[]): Promise<SafeCheck> {
  let count = 0;
  for (const net of networks) {
    const network = net.chain.name;
    try {
      if (!(await probe.current.hasCode(net, address))) return { ok: false, reason: "no_safe", network };
      const owners = await probe.current.owners(net, address);
      if (!owners) return { ok: false, reason: "no_safe", network };
      if (!owners.some((o) => o.toLowerCase() === owner.toLowerCase())) return { ok: false, reason: "not_owner", network };
      count = owners.length;
    } catch {
      return { ok: false, reason: "unanswered", network };
    }
  }
  return { ok: true, networks: networks.map((n) => n.chain.name), owners: count };
}

const short = (w: string) => {
  const a = isAddress(w, { strict: false }) ? getAddress(w) : w;
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
};

/** The sentence a person reads when a Safe is refused. */
export function safeRefusal(c: Extract<SafeCheck, { ok: false }>, owner: string): string {
  if (c.reason === "no_safe") return `There is no shared wallet (Safe) at this address on ${c.network}, where your impacts are sold. Money sent to it would be lost.`;
  if (c.reason === "not_owner") return `This Safe exists, but ${short(owner)} is not one of its owners. Sign in with an owner's wallet, or give another Safe.`;
  return `We could not check this address: ${c.network} did not answer. Nothing was saved.`;
}
