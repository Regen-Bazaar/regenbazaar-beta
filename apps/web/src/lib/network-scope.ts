// One rule for what counts together: a main network counts itself only, and the test networks count with each other but
// never with a main network. Test impact and test points never appear on a main network, and main-network impact never
// on a test one. Every read that adds across networks goes through these.
import { eq, notInArray, sql, type SQL } from "drizzle-orm";
import { listings, impactSubmissions } from "@rb/db/schema";
import { isMainnet, mainnetChainIds, type Network } from "./networks";

/** Where clause for a listing's network: the asked network, else every test network (never a main network). */
export const listingChainScope = (chainId?: number): SQL => (chainId !== undefined ? eq(listings.chainId, chainId) : notInArray(listings.chainId, mainnetChainIds()));

/** The chain id to pass to a points or board read for the network being viewed: a main network asks for itself, a test network for none (every test network counts). */
export const scopeChainId = (net: Pick<Network, "chain">): number | undefined => (isMainnet(net) ? net.chain.id : undefined);

/** Same for a plain list of chain ids (holdings and purchase rows): true when `chainId` counts for the asked network. */
export const inChainScope = (chainId: number, asked?: number): boolean => (asked !== undefined ? chainId === asked : !mainnetChainIds().includes(chainId));

/**
 * Where clause for a submission as the network being viewed counts it. A main network: listed on that network, or not
 * listed anywhere and submitted for it. A test network: everything that is not a main network's (a report with no chain
 * counts as a test-network one). Never lets test impact into a main network's counts, or the other way round.
 */
export function submissionInScope(net: Pick<Network, "chain">, defaultChainId: number): SQL {
  const main = isMainnet(net);
  const ids = sql.join((main ? [net.chain.id] : mainnetChainIds()).map((c) => sql`${c}`), sql`, `);
  const test = (col: SQL) => (main ? sql`${col} in (${ids})` : sql`${col} not in (${ids})`);
  return sql`(
    exists (select 1 from ${listings} l where l.submission_id = ${impactSubmissions.id} and ${test(sql`l.chain_id`)})
    or (not exists (select 1 from ${listings} l where l.submission_id = ${impactSubmissions.id}) and ${test(sql`coalesce(${impactSubmissions.chainId}, ${defaultChainId})`)})
  )`;
}
