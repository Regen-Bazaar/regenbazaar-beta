// Everything the watcher is pointed at. Public addresses only: keys, bot token, chat ids and paid node URLs are Worker
// secrets (see Env). Switching a network from revision 4 to generation 5 = replace the addresses and the schema here
// (the event signatures are the same), then deploy.
import type { Hex } from "./events.ts";

export interface WatchedContract {
  address: Hex;
  name: string; // shown in alerts
}
export interface GasWallet {
  name: string;
  address: Hex;
  minWei: string; // alert below this balance
}
export interface ChainConfig {
  chainId: number;
  name: string;
  explorer: string; // base url, no trailing slash
  rpc: string[]; // public node urls, tried in order after the secret ones
  confirmations: number; // blocks behind the head that count as settled
  maxRange: number; // widest eth_getLogs range per request
  maxChunks: number; // requests per chain and run (catch-up after a missed run)
  eas: Hex;
  schemaUID: Hex;
  contracts: WatchedContract[]; // token, sale, marketplace, timelock, resolver, both Safes: admin events are read from these
  coinDecimals?: Record<string, number>; // sale coins that do not have 6 decimals, by lower-case address
  gasWallets: GasWallet[];
  recorder: boolean; // the site's recorder must be advancing on this chain
}
export interface WatcherConfig {
  site: string; // https://app.regenbazaar.com
  lang: "ru" | "en";
  chains: ChainConfig[];
  nameServers: { domain: string; expected: string[] };
  dailyHourUtc: number;
  graceSec: number; // wait for the site's listing before calling a record forged
  repeatSec: number; // forged alert repeats this often until confirmed
  confirmSec: number; // a new record is sent again this often until a person confirms it
  recorderMaxAgeSec: number;
  siteFailsBeforeAlert: number;
}

/** Where the watcher keeps its place and open alerts: one strongly consistent store (a Durable Object in production). */
export interface Store {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Env {
  STATE: Store;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_CHAT_IDS: string; // comma separated, the approved chats (also the only ones that may confirm)
  TELEGRAM_WEBHOOK_SECRET: string;
  START_BLOCKS?: string; // JSON {"<chainId>": block}: first run only, to replay a past event
  [key: string]: unknown; // RPC_URL_<chainId>, RPC_FALLBACK_URL_<chainId> secrets
}

const CELO_SEPOLIA: ChainConfig = {
  chainId: 11142220,
  name: "Celo Sepolia",
  explorer: "https://celo-sepolia.blockscout.com",
  rpc: ["https://forno.celo-sepolia.celo-testnet.org"],
  confirmations: 3,
  maxRange: 5000,
  maxChunks: 2,
  eas: "0x82448c9c9b95Da5dCe9905F9C59CcCA0DF346df8",
  // Revision 4 schema, the contracts live on Celo Sepolia today (deployments/celo-sepolia.json "revision4").
  schemaUID: "0x6541ad9934badc173556aa02ee62b0a5823cdd6605c9786d4e1e326817425a6b",
  contracts: [
    { address: "0xa46c092D014D8Fc79712f566F5b96BDfa3Af53A5", name: "tRWI" },
    { address: "0x7F992AAbE7D6EB69363711CdDeaf8895646A0C69", name: "Primary sale" },
    { address: "0x36AE5263280A4F371975512f362ee5eEfDCFe166", name: "Marketplace" },
    { address: "0xbcb23d2792c016D7ab5752EA05A6c1b78C143764", name: "Timelock" },
    { address: "0x7AaDFBDbb21f8F208119266aFC81585357BBb18E", name: "Attester resolver" },
  ],
  gasWallets: [
    { name: "voucher signer", address: "0x3f10abC23cDE2e2ed4198232B833aA67F23108df", minWei: "20000000000000000" },
    { name: "attester", address: "0xfF8C07Cc87Ecf621743689AA7dD70A9E60f33322", minWei: "20000000000000000" },
    { name: "withdrawer", address: "0x12351592A932DC906a61EF02E962fa83499C6be4", minWei: "20000000000000000" },
  ],
  recorder: true,
};

export const CONFIG: WatcherConfig = {
  site: "https://app.regenbazaar.com",
  lang: "ru",
  chains: [CELO_SEPOLIA],
  nameServers: { domain: "regenbazaar.com", expected: ["james.ns.cloudflare.com", "tara.ns.cloudflare.com"] },
  dailyHourUtc: 6,
  graceSec: 300,
  repeatSec: 300,
  confirmSec: 4 * 3600,
  recorderMaxAgeSec: 1200,
  siteFailsBeforeAlert: 3,
};
