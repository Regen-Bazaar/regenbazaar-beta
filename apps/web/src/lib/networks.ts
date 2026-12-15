// Network registry (client-safe: public addresses only, NO keys). One site serves every enabled network; the
// visitor's choice lives in the `rb_network` cookie (server: lib/network-server.ts, client: NetworkProvider).
// Addresses are the committed deployments (packages/contracts/deployments/*.json).
import { defineChain, type Chain } from "viem";

type Hex = `0x${string}`;

export const NATIVE = "0x0000000000000000000000000000000000000000" as const;

export interface SaleCurrency {
  address: Hex; // NATIVE or an ERC-20 allowlisted on RegenPrimarySale
  symbol: string;
  decimals: number;
  testMint?: boolean; // testnet stand-in token with a public mint() (demo buyers can fund themselves)
}

/**
 * USD value of one unit of the sale currency, used to turn a v0.2 USD price into a token amount.
 * USDG / tUSDG are dollar stablecoins (1). Test CELO has no market value; on the test network it is counted
 * as $1 so prices stay comparable. Mainnet primary sales settle in a stablecoin (decision D4).
 */
/** Explorer page of one tRWI edition collection (Etherscan-family and Blockscout use different paths). */
export function tokenInstanceUrl(net: Network, tokenId: string | number | bigint): string {
  const url = net.chain.blockExplorers?.default.url ?? "";
  return url.includes("arbiscan")
    ? `${url}/nft/${net.trwi}/${String(tokenId)}`
    : `${url}/token/${net.trwi}/instance/${String(tokenId)}`;
}

export function usdPerUnit(_currency: SaleCurrency): number {
  return 1;
}

/** Revision 4 listings store the price per edition in USD with this many decimals, independent of the coin. */
export const USD_PRICE_DECIMALS = 6;

/** The coin a buyer pays with by default: the first revision 4 stablecoin, else today's sale currency. */
export function payCoin(net: Pick<Network, "primarySaleVersion" | "saleCurrency" | "saleCurrencies">): SaleCurrency {
  return buyerCurrencies(net)[0] ?? net.saleCurrency;
}

/** Where a tester gets the pay coin: Circle's faucet for USDC, Paxos's for USDG. */
export function coinFaucet(coin: SaleCurrency): { name: string; url: string } | null {
  if (coin.symbol.startsWith("USDC")) return { name: "Circle faucet", url: "https://faucet.circle.com/" };
  if (coin.symbol === "USDG") return { name: "Paxos faucet", url: "https://faucet.paxos.com/" };
  return null;
}

/** Coins a buyer may pay with on this network: the revision 4 list, else today's single sale currency. */
export function buyerCurrencies(net: Pick<Network, "primarySaleVersion" | "saleCurrency" | "saleCurrencies">): SaleCurrency[] {
  return net.primarySaleVersion >= 3 ? (net.saleCurrencies ?? []) : [net.saleCurrency];
}

/** The listed coin with this address (case-insensitive), or undefined when it is not accepted here. */
export function findBuyerCurrency(net: Pick<Network, "primarySaleVersion" | "saleCurrency" | "saleCurrencies">, address: string): SaleCurrency | undefined {
  const a = address.toLowerCase();
  return buyerCurrencies(net).find((c) => c.address.toLowerCase() === a);
}

/** Exact conversion of a USD amount (USD_PRICE_DECIMALS) into a stablecoin's own units. Refuses coins with fewer decimals. */
export function usdToTokenUnits(usd: bigint, c: Pick<SaleCurrency, "decimals">): bigint {
  if (!Number.isInteger(c.decimals) || c.decimals < USD_PRICE_DECIMALS) throw new Error(`a coin with ${c.decimals} decimals cannot hold a USD price exactly`);
  return usd * 10n ** BigInt(c.decimals - USD_PRICE_DECIMALS);
}

/** Unit a listing's stored pricePerEdition is in: USD for revision 4 and generation 5 listings, else the network's sale currency. */
export function listingPriceUnit(net: Network, contractGeneration: number): { decimals: number; symbol: string } {
  return contractGeneration >= 4 ? { decimals: USD_PRICE_DECIMALS, symbol: "USD" } : { decimals: net.saleCurrency.decimals, symbol: net.saleCurrency.symbol };
}

export interface Network {
  key: NetworkKey;
  chain: Chain;
  appUrl: string; // public deployment of the app for this network (for the network switcher)
  eas: Hex;
  schemaUID: Hex;
  primarySale: Hex;
  // RegenPrimarySale voucher version at `primarySale`: 1 = no partner share, 2 = partner share (EIP-712 domain "2"),
  // 3 = contract revision 4 (RegenPrimarySaleV3 + TRWIV4 + ImpactClaim v2 attestation, stablecoins only).
  // 4 = contract generation 5 (TRWIV5 + RegenPrimarySaleV4, ImpactClaim v3); no network uses it until it is deployed.
  // Flip to 3 only together with the revision 4 addresses (primarySale, trwi, schemaUID, marketplace) after the
  // owner's yes; every network stays on 2 until then.
  primarySaleVersion: 1 | 2 | 3 | 4;
  // Revision 4 resale marketplace (RegenMarketplaceV2); unset before the switch.
  marketplace?: Hex;
  trwi: Hex;
  saleCurrency: SaleCurrency;
  // Revision 4 (primarySaleVersion 3) only: every stablecoin the buyer may choose at purchase (owner decision
  // 28.11.2026). Listings then carry a USD price, converted per coin. Unused while the network is on 2.
  saleCurrencies?: SaleCurrency[];
  // Token ids already used on-chain outside the app (scripts); the app's next tokenId starts above this.
  tokenIdFloor?: number;
}

export type NetworkKey = "celo-sepolia" | "arbitrum-sepolia" | "robinhood-testnet" | "arc-mainnet" | "celo-mainnet" | "arbitrum-one";

function celoSepolia(): Network {
  const rpc = process.env.NEXT_PUBLIC_CELO_SEPOLIA_RPC ?? "https://forno.celo-sepolia.celo-testnet.org";
  return {
    key: "celo-sepolia",
    appUrl: "",
    chain: defineChain({
      id: 11142220,
      name: "Celo Sepolia",
      nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
      rpcUrls: { default: { http: [rpc] } },
      blockExplorers: { default: { name: "Blockscout", url: "https://celo-sepolia.blockscout.com" } },
      testnet: true,
    }),
    eas: "0x82448c9c9b95Da5dCe9905F9C59CcCA0DF346df8",
    // Revision 4, deployed and switched 02.12.2026 (deployments/celo-sepolia.json "revision4").
    // Before: schema 0xc9c7…f64e, sale v2 0x02f8…4f76, TRWI 0xA1A1…a8f0.
    schemaUID: "0x6541ad9934badc173556aa02ee62b0a5823cdd6605c9786d4e1e326817425a6b",
    primarySale: "0x7F992AAbE7D6EB69363711CdDeaf8895646A0C69", // RegenPrimarySaleV3
    primarySaleVersion: 3,
    marketplace: "0x36AE5263280A4F371975512f362ee5eEfDCFe166", // RegenMarketplaceV2
    trwi: "0xa46c092D014D8Fc79712f566F5b96BDfa3Af53A5", // TRWIV4 proxy
    saleCurrency: { address: NATIVE, symbol: "CELO", decimals: 18 },
    // Revision 4, payment in Circle USDC only (owner decision 06.12.2026; USDm, added 28.11, is dropped).
    // developers.circle.com/stablecoins/usdc-contract-addresses. The sale contract may still allow USDm on chain
    // until the timelock removes it; the site neither offers nor signs it.
    saleCurrencies: [
      { address: "0x01C5C0122039549AD1493B8220cABEdD739BC44E", symbol: "USDC", decimals: 6 },
    ],
  };
}

function arbitrumSepolia(): Network {
  const rpc = process.env.NEXT_PUBLIC_ARBITRUM_SEPOLIA_RPC ?? "https://sepolia-rollup.arbitrum.io/rpc";
  return {
    key: "arbitrum-sepolia",
    appUrl: "https://app.regenbazaar.com",
    chain: defineChain({
      id: 421614,
      name: "Arbitrum Sepolia",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [rpc] } },
      // Arbiscan: Blockscout shows third-party gambling ads on tx pages (seen 2026-11-16).
      blockExplorers: { default: { name: "Arbiscan", url: "https://sepolia.arbiscan.io" } },
      testnet: true,
    }),
    eas: "0x95cD0E3bDbC670e057416D65C89B584a9a24d95d",
    // Revision 4, redeployed 02.12.2026 with the audit fixes (deployments/arbitrum-sepolia.json "revision4"),
    // switched 02.12.2026 on the owner's yes. Before: schema 0xa702…d983, sale v2 0xf405…93F4, TRWI 0x6F2C…e9da.
    schemaUID: "0xd02074870d6a473151d7f85c12718fc0b7e600fac3001d7fbac22f052631d8d3",
    primarySale: "0x0AbbEa7A36eB4d66A264E5908032fD8835a9A34C", // RegenPrimarySaleV3
    primarySaleVersion: 3,
    marketplace: "0x120fbD2A998f5280e412C29CC9b25CE00dA353bB", // RegenMarketplaceV2
    trwi: "0xa9C4FFDA1Be1b2eFd05FAE25A48399E17D4D2cf8", // TRWIV4 proxy
    // Revision 4 sells in saleCurrencies below; saleCurrency stays for the generation-3 history on screens.
    // NEXT_PUBLIC_SALE_CURRENCY=tUSDG switches to the stand-in while the Paxos testnet faucet is not
    // dispensing; both tokens are allowlisted on RegenPrimarySale.
    saleCurrency:
      process.env.NEXT_PUBLIC_SALE_CURRENCY === "tUSDG"
        ? // TestUSDG (packages/contracts/src/testnet): same interface as USDG, NOT issued by Paxos.
          { address: "0x738B0C655E050320764EA1A7191BEA226B053410", symbol: "tUSDG", decimals: 6, testMint: true }
        : // Paxos Global Dollar (USDG) testnet token — docs.paxos.com/guides/stablecoin/usdg/testnet
          { address: "0xFFC95faa3d63Cde504a05B567C600B78C0b41892", symbol: "USDG", decimals: 6 },
    // Revision 4 (owner decision 28.11.2026): Circle USDC only, developers.circle.com/stablecoins/usdc-contract-addresses.
    saleCurrencies: [{ address: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d", symbol: "USDC", decimals: 6 }],
  };
}

function robinhoodTestnet(): Network {
  const rpc = process.env.NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC ?? "https://rpc.testnet.chain.robinhood.com";
  return {
    key: "robinhood-testnet",
    appUrl: "https://robinhood.regenbazaar.com",
    chain: defineChain({
      id: 46630,
      name: "Robinhood Chain Testnet",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [rpc] } },
      blockExplorers: { default: { name: "Blockscout", url: "https://explorer.testnet.chain.robinhood.com" } },
      testnet: true,
    }),
    eas: "0x95cD0E3bDbC670e057416D65C89B584a9a24d95d",
    schemaUID: "0xa702ff6a03caf077d7c3d9631cca826721f83f0b62c7d9c73640bf2bb749d983",
    primarySale: "0x7E8bE9B2278EF55c3C05316035d0F9BA35757FCf", // v2 (partner share), 2026-10-06
    primarySaleVersion: 2,
    trwi: "0x6F2C6F81DDd35199d2e015710c61CC6D8B5de9da",
    // Paxos Global Dollar (USDG) on Robinhood Chain testnet (the Paxos faucet dispenses here).
    saleCurrency: { address: "0x7E955252E15c84f5768B83c41a71F9eba181802F", symbol: "USDG", decimals: 6 },
  };
}

// Arc mainnet: REAL USDC. Market-only deployment (packages/contracts/deployments/arc-mainnet.json).
// Hidden since 2026-11-16 (owner decision): not in LINK_ONLY_NETWORKS, so ?network=arc-mainnet falls back to the default.
// Kept as a record; to restore, add "arc-mainnet" back to LINK_ONLY_NETWORKS and revert the banner/footer copy.
function arcMainnet(): Network {
  const rpc = process.env.NEXT_PUBLIC_ARC_MAINNET_RPC ?? "https://rpc.mainnet.arc.io";
  return {
    key: "arc-mainnet",
    appUrl: "",
    chain: defineChain({
      id: 5042,
      name: "Arc",
      // Gas is native USDC with 18 decimals; transfers go through the 6-decimals ERC-20 view below.
      nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
      rpcUrls: { default: { http: [rpc] } },
      blockExplorers: { default: { name: "Arcscan", url: "https://explorer.arc.io" } },
      testnet: false,
    }),
    eas: "0x6446Cf9161F58A3FadEf2f3711265054c5DA84aC",
    schemaUID: "0xfe0a11249a41ddf3f879036e89b0c82d2e954b625467cb189461b0897494e2fc",
    primarySale: "0x1D4513a40a8DF2046899d72a6634c8eEa9ffbDdE",
    primarySaleVersion: 2,
    trwi: "0x79E4bEAF41F415cE3DF55DaDe3F86423e5399030",
    tokenIdFloor: 1, // tokenId 1 = script smoke purchase 2026-10-07 (tx 0x3f16…2be3)
    // Circle USDC (ERC-20 interface of native USDC), docs.arc.io/arc/references/contract-addresses
    saleCurrency: { address: "0x3600000000000000000000000000000000000000", symbol: "USDC", decimals: 6 },
  };
}

// The two main networks of the launch (contract generation 5). Hidden: not in ENABLED_NETWORKS or LINK_ONLY_NETWORKS, so
// no visitor can select them, and closed for sale (the sales switch has no row for a main network = closed). They carry no
// contract address on purpose: every address is zero until the contracts are deployed and an owner decision opens them.
// The zero address as a contract is refused by `isDeployed` before anything is signed or shown.
function mainnetStub(key: "celo-mainnet" | "arbitrum-one"): Network {
  const celo = key === "celo-mainnet";
  const rpc = celo ? "https://forno.celo.org" : "https://arb1.arbitrum.io/rpc";
  return {
    key,
    appUrl: "",
    chain: defineChain({
      id: celo ? 42220 : 42161,
      name: celo ? "Celo" : "Arbitrum One",
      nativeCurrency: celo ? { name: "CELO", symbol: "CELO", decimals: 18 } : { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [rpc] } },
      blockExplorers: { default: celo ? { name: "Celoscan", url: "https://celoscan.io" } : { name: "Arbiscan", url: "https://arbiscan.io" } },
      testnet: false,
    }),
    eas: NATIVE,
    schemaUID: ZERO_HASH,
    primarySale: NATIVE,
    primarySaleVersion: 4,
    trwi: NATIVE,
    saleCurrency: { address: NATIVE, symbol: "USDC", decimals: 6 },
    saleCurrencies: [],
  };
}
const ZERO_HASH = "0x0000000000000000000000000000000000000000000000000000000000000000" as const;

/** Main networks of the launch, hidden and closed until they are deployed and opened. */
export const MAINNET_KEYS: NetworkKey[] = ["celo-mainnet", "arbitrum-one"];

const BUILDERS: Record<NetworkKey, () => Network> = {
  "celo-mainnet": () => mainnetStub("celo-mainnet"),
  "arbitrum-one": () => mainnetStub("arbitrum-one"),
  "celo-sepolia": celoSepolia,
  "arbitrum-sepolia": arbitrumSepolia,
  "robinhood-testnet": robinhoodTestnet,
  "arc-mainnet": arcMainnet,
};

/** Networks offered in the site's network switcher. Each report is listed on ONE of them (chosen at submission). */
export const ENABLED_NETWORKS: NetworkKey[] = ["arbitrum-sepolia", "robinhood-testnet", "celo-sepolia"];
/** Selectable only by link (?network=<key>), never listed in the switcher or the network counts. */
export const LINK_ONLY_NETWORKS: NetworkKey[] = [];
export const DEFAULT_NETWORK_KEY: NetworkKey = "arbitrum-sepolia";
export const NETWORK_COOKIE = "rb_network";

export function isNetworkKey(v: unknown): v is NetworkKey {
  return typeof v === "string" && ([...ENABLED_NETWORKS, ...LINK_ONLY_NETWORKS] as string[]).includes(v);
}

/** Resolve a (possibly untrusted) key to an enabled network; unknown -> default. */
export function getNetwork(key?: string | null): Network {
  return BUILDERS[isNetworkKey(key) ? key : DEFAULT_NETWORK_KEY]();
}

export function networkByChainId(chainId: number): Network | undefined {
  return [...allNetworks(), ...mainnetNetworks()].find((n) => n.chain.id === chainId);
}

/** The hidden main networks (not selectable by a visitor). */
export function mainnetNetworks(): Network[] {
  return MAINNET_KEYS.map((k) => BUILDERS[k]());
}

/** A main network is one the chain does not call a test network. */
export const isMainnet = (net: Pick<Network, "chain">) => !net.chain.testnet;

/**
 * True when any network (test or main) already runs contract generation 5 with contracts set. From then on the shared
 * access code is refused everywhere (validator-auth.ts), whatever VALIDATOR_AUTH says.
 */
export function generation5Deployed(nets: Pick<Network, "primarySaleVersion" | "primarySale" | "trwi">[] = [...allNetworks(), ...mainnetNetworks()]): boolean {
  return nets.some((n) => n.primarySaleVersion === 4 && isDeployed(n));
}

/** Contracts are set (not the zero address). A network that is not deployed can show nothing and sell nothing. */
export const isDeployed = (net: Pick<Network, "primarySale" | "trwi">) => net.primarySale !== NATIVE && net.trwi !== NATIVE;

/**
 * The chains whose impact may be counted or shown next to this network: a main network sees itself only, a test network
 * sees the test networks. Test impact is never counted on a main network and main impact never on a test network.
 */
export function chainsInScope(net: Pick<Network, "chain">): number[] {
  if (isMainnet(net)) return [net.chain.id];
  return allNetworks().filter((n) => !isMainnet(n)).map((n) => n.chain.id);
}

/** Chain ids of the launch's main networks (the exclusion list for test-network counts). */
export const mainnetChainIds = (): number[] => mainnetNetworks().map((n) => n.chain.id);

export function enabledNetworks(): Network[] {
  return ENABLED_NETWORKS.map((k) => BUILDERS[k]());
}

/** Every selectable network, link-only ones included (wallet config, approvals). */
export function allNetworks(): Network[] {
  return [...ENABLED_NETWORKS, ...LINK_ONLY_NETWORKS].map((k) => BUILDERS[k]());
}
