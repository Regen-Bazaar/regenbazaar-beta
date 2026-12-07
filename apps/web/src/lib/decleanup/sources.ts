// The partner cleanup records Regen Bazaar reads: one row per chain and contract. Every registry key starts with the
// source, so several chains and contract versions live side by side. A contract that is not listed here is never read
// (DeCleanup's old Celo contract and its first version on Arbitrum are history, not sources).
export const CLEANUP_SOURCES = {
  "celo-submission-v1": {
    key: "celo-submission-v1",
    reader: "submission-v1",
    chainId: 42220,
    chainName: "Celo",
    contract: "0x2f3654f0ad8117c41185c589dcd0ea22522fe5af",
    rpcEnv: "DECLEANUP_RPC_URL",
    explorer: "https://celoscan.io",
  },
  "base-cleanup-v1": {
    key: "base-cleanup-v1",
    reader: "base-cleanup-v1",
    chainId: 8453,
    chainName: "Base",
    contract: "0x69715d43ea6d46f65045fce2391d9b7f89ec819f",
    rpcEnv: "DECLEANUP_BASE_RPC_URL",
    explorer: "https://basescan.org",
  },
} as const;

export type CleanupSourceKey = keyof typeof CLEANUP_SOURCES;
export type CleanupSource = (typeof CLEANUP_SOURCES)[CleanupSourceKey];

export const isCleanupSource = (v: unknown): v is CleanupSourceKey => typeof v === "string" && Object.hasOwn(CLEANUP_SOURCES, v);

/** A cleanup number as typed: digits only, no leading zeros (Celo starts at 0). */
export const isCleanupId = (v: unknown): v is string => typeof v === "string" && /^(0|[1-9][0-9]{0,17})$/.test(v);
