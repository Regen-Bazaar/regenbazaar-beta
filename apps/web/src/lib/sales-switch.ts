// The sales switch: one state per network, kept in the database and read by the voucher route on every call, so a
// change takes effect at once and needs no deploy. closed = nobody can buy, team = only the wallets of signed-in team
// members (validators and admins), open = everybody. A network with no row is open when it is a test network and closed
// when it is a main network, so a main network never sells by accident.
import { and, eq, inArray, sql } from "drizzle-orm";
import { networkSales, users } from "@rb/db/schema";
import type { DB } from "@rb/db";
import type { Network } from "./networks";

export const SALES_STATES = ["closed", "team", "open"] as const;
export type SalesState = (typeof SALES_STATES)[number];
export const isSalesState = (s: unknown): s is SalesState => typeof s === "string" && (SALES_STATES as readonly string[]).includes(s);

export const defaultSalesState = (net: Pick<Network, "chain">): SalesState => (net.chain.testnet ? "open" : "closed");

export async function salesStateOf(db: DB, net: Pick<Network, "chain">): Promise<SalesState> {
  const [row] = await db.select({ state: networkSales.state }).from(networkSales).where(eq(networkSales.chainId, net.chain.id)).limit(1);
  return row && isSalesState(row.state) ? row.state : defaultSalesState(net);
}

export async function isTeamWallet(db: DB, wallet: string): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(sql`lower(${users.walletAddress}) = ${wallet.toLowerCase()}`, eq(users.active, true), inArray(users.role, ["validator", "admin"])))
    .limit(1);
  return !!row;
}

export interface SalesRefusal {
  status: number;
  error: string;
}

/**
 * Whether a voucher may be made now, and in which state the network is. `buyer` is the wallet the voucher would be made
 * out to. `namesBuyer` is false for the old contracts, whose voucher cannot be made out to one wallet: the team state
 * cannot be enforced there, so it refuses.
 */
export async function salesCheck(db: DB, net: Pick<Network, "chain">, buyer: string | null, namesBuyer: boolean): Promise<{ state: SalesState; refusal: SalesRefusal | null }> {
  const state = await salesStateOf(db, net);
  if (state === "open") return { state, refusal: null };
  if (state === "closed" || !namesBuyer) return { state, refusal: { status: 403, error: "sales are not open on this network yet" } };
  if (!buyer) return { state, refusal: { status: 422, error: "connect your wallet to buy" } };
  return { state, refusal: (await isTeamWallet(db, buyer)) ? null : { status: 403, error: "sales on this network are open to the team only for now" } };
}
