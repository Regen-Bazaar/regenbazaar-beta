// Event signatures, role names and function selectors the watcher understands. Every constant is checked against
// viem's keccak in test/events.test.ts, so a typo cannot hide here.
export type Hex = `0x${string}`;

export const TOPIC = {
  Attested: "0x8bf46bf4cfd674fa735a3d63ec1c9ad4153f033c290341f3a588b75685141b35",
  Paused: "0x62e78cea01bee320cd4e420270b5ea74000d11b0c9f74754ebdbfc544b05a258",
  Unpaused: "0x5db9ee0a495bf2e6ff9c91a7834c1ba4fdd244a5e8aa4e537bd38aeae4b073aa",
  RoleGranted: "0x2f8788117e7eff1d82e926ec794901d17c78024a50270940304540a733656f0d",
  RoleRevoked: "0xf6391f5c32d9c69d2a47ea670b442974b53935d1edc7fd64eb21e047a839171b",
  CallScheduled: "0x4cf4410cc57040e44862ef0f45f3dd5a5e02db8eb8add648d4b0e236f1d07dca",
  CallExecuted: "0xc2617efa69bab66782fa219543714338489c4e9e178271560a91b82c3f612b58",
  Cancelled: "0xbaa1eb22f2a492ba1a5fea61b8df4d27c6c8b5f3971e63bb58fa14ff72eedb70",
  MinDelayChange: "0x11c24f4ead16507c69ac467fbd5e4eed5fb5c699626d2cc6d66421df253886d5",
  ImpactWithdrawn: "0x07dc902946f2acef54ee25ece0cf8d2892c3a0f71489c1699966ff63e2f90cfb",
  ImpactReinstated: "0x18dd91590adf581a78c02ee61168cbcb893fb63d1a768148cd82f242b6a2c2e9",
  Upgraded: "0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b",
  FeeRecipientUpdated: "0x7a7b5a0a132f9e0581eb8527f66eae9ee89c2a3e79d4ac7e41a1f1f4d48a7fc2",
  CurrencyAllowed: "0x7f9c925d65de277c6a816caf8c29947b41bc528dc4c6a454fb1b58ad9a703d18",
  Sold: "0x8c517a0b10fda6f7e9f35611e58c465ad3c4d7c90e3ac1a80210d0c235d2051b",
  AddedOwner: "0x9465fa0c962cc76958e6373a993326400c1c94f8be2fe3a952adfa7f60b2ea26",
  RemovedOwner: "0xf8d49fc529812e9a7c5c50e69c20f0dccc0db8fa95c98bc58cc9a4f1c1299eaf",
  ChangedThreshold: "0x610f7ff2b304ae8903c3de74c60c6ab1f7d6226b3f52c5161905bb5ad4039c93",
  EnabledModule: "0xecdf3a3effea5783a3c4c2140e677577666428d44ed9d474a0b3a4c9943f8440",
  DisabledModule: "0xaab4fa2b463f581b2b32cb3b7e3b704b9ce37cc209b5fb4d77e593ace4054276",
  ChangedGuard: "0x1151116914515bc0891ff9047a6cb32cf902546f83066499bcf8ba33d2353fa2",
  ChangedModuleGuard: "0xcd1966d6be16bc0c030cc741a06c6e0efaf8d00de2c8b6a9e11827e125de8bb8",
  ChangedFallbackHandler: "0x5ac6c46c93c8d0e53714ba3b53db3e7c046da994313d7ed0d192028bc7c228b0",
} as const;

export const SIGNATURE: Record<keyof typeof TOPIC, string> = {
  Attested: "Attested(address,address,bytes32,bytes32)",
  Paused: "Paused(address)",
  Unpaused: "Unpaused(address)",
  RoleGranted: "RoleGranted(bytes32,address,address)",
  RoleRevoked: "RoleRevoked(bytes32,address,address)",
  CallScheduled: "CallScheduled(bytes32,uint256,address,uint256,bytes,bytes32,uint256)",
  CallExecuted: "CallExecuted(bytes32,uint256,address,uint256,bytes)",
  Cancelled: "Cancelled(bytes32)",
  MinDelayChange: "MinDelayChange(uint256,uint256)",
  ImpactWithdrawn: "ImpactWithdrawn(bytes32,uint256,address,string)",
  ImpactReinstated: "ImpactReinstated(bytes32,uint256,address)",
  Upgraded: "Upgraded(address)",
  FeeRecipientUpdated: "FeeRecipientUpdated(address)",
  CurrencyAllowed: "CurrencyAllowed(address,bool)",
  Sold: "Sold(uint256,address,address,uint256,address,(uint256,uint256,uint256,uint256,address,address))",
  AddedOwner: "AddedOwner(address)",
  RemovedOwner: "RemovedOwner(address)",
  ChangedThreshold: "ChangedThreshold(uint256)",
  EnabledModule: "EnabledModule(address)",
  DisabledModule: "DisabledModule(address)",
  ChangedGuard: "ChangedGuard(address)",
  ChangedModuleGuard: "ChangedModuleGuard(address)",
  ChangedFallbackHandler: "ChangedFallbackHandler(address)",
};

/** A Safe's own changes: who controls it. The value is one word, indexed or not depending on the Safe version. */
export const SAFE_CHANGES: Record<string, string> = Object.fromEntries(
  (["AddedOwner", "RemovedOwner", "ChangedThreshold", "EnabledModule", "DisabledModule", "ChangedGuard", "ChangedModuleGuard", "ChangedFallbackHandler"] as const).map((n) => [TOPIC[n], n]),
);

/** Events read from our own contracts (everything except the EAS record, which is filtered by schema). */
export const OWN_TOPICS: string[] = Object.entries(TOPIC)
  .filter(([k]) => k !== "Attested")
  .map(([, v]) => v);

export const ROLE_NAMES: Record<string, string> = {
  "0x0000000000000000000000000000000000000000000000000000000000000000": "DEFAULT_ADMIN_ROLE",
  "0xca77cd8f9856ef5fcd36f6b15bf469fe216c2f9114f60dd031f0a2b97b67aaa9": "ATTESTER_ROLE",
  "0x55435dd261a4b9b3364963f7738a7a662ad9c84396d64be3365284bb7f0a5041": "GUARDIAN_ROLE",
  "0x8ec07e268e32cae7f300b49ad34f20106d088445cb9d9b2d62cbd864638308b2": "PAYER_ROLE",
  "0xe2f4eaae4a9751e85a3e4a7b9587827a877f29914755229b07a7b2da98285f70": "SIGNER_ROLE",
  "0x9f2df0fed2c77648de5860a4cc508cd0818c85b8b8a1ab4ceeef8d981c8956a6": "MINTER_ROLE",
  "0x189ab7a9244df0848122154315af71fe140f3db0fe014031783b0946b8c9d2e3": "UPGRADER_ROLE",
  "0x10dac8c06a04bec0b551627dad28bc00d6516b0caacd1c7b345fcdb5211334e4": "WITHDRAWER_ROLE",
  "0xb09aa5aeb3702cfd50b6b62bc4532604938f21248a27a1d5ca736082b6819cc1": "PROPOSER_ROLE",
  "0xd8aa0f3194971a2a116679f7c2090f6939c8d4e01a2a8d7e41d55e5351469e63": "EXECUTOR_ROLE",
  "0xfd643c72710c63c0180259aba6b2d05451e3591a24e58b62239378085726f783": "CANCELLER_ROLE",
  "0x5f58e3a2316349923ce3780f8d587db2d72378aed66a8261c916544fa6846ca5": "TIMELOCK_ADMIN_ROLE",
};

export const SELECTORS: Record<string, string> = {
  "0x2f2ff15d": "grantRole",
  "0xd547741f": "revokeRole",
  "0x36568abe": "renounceRole",
  "0x4f1ef286": "upgradeToAndCall",
  "0x3f4ba83a": "unpause",
  "0x8456cb59": "pause",
  "0xe74b981b": "setFeeRecipient",
  "0xe1aec493": "setCurrencyAllowed",
  "0x64d62353": "updateDelay",
  "0x06a53665": "withdraw",
  "0x89099a63": "reinstate",
};

export const SELECTOR_SIGNATURE: Record<string, string> = {
  "0x2f2ff15d": "grantRole(bytes32,address)",
  "0xd547741f": "revokeRole(bytes32,address)",
  "0x36568abe": "renounceRole(bytes32,address)",
  "0x4f1ef286": "upgradeToAndCall(address,bytes)",
  "0x3f4ba83a": "unpause()",
  "0x8456cb59": "pause()",
  "0xe74b981b": "setFeeRecipient(address)",
  "0xe1aec493": "setCurrencyAllowed(address,bool)",
  "0x64d62353": "updateDelay(uint256)",
  "0x06a53665": "withdraw(bytes32,string)",
  "0x89099a63": "reinstate(bytes32)",
};

export interface RawLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string; // hex
  transactionHash: string;
  logIndex: string; // hex
}

const HEX_RE = /^0x[0-9a-fA-F]*$/;
export const isHex = (v: unknown, bytes?: number): v is Hex =>
  typeof v === "string" && HEX_RE.test(v) && (bytes === undefined || v.length === 2 + bytes * 2);

export const word = (data: string, i: number): string => "0x" + data.slice(2 + 64 * i, 2 + 64 * (i + 1));
export const addrOf = (w: string): string => "0x" + w.slice(-40).toLowerCase();
export const numOf = (w: string): bigint => (w.length > 2 ? BigInt(w) : 0n);

export interface CallInfo {
  selector: string;
  fn: string | null;
  args: { role?: string; account?: string; address?: string; flag?: boolean };
}

/** Name what a timelock call does, for the people who must decide whether to cancel it. */
export function describeCall(calldata: string): CallInfo {
  const selector = calldata.slice(0, 10).toLowerCase();
  const fn = SELECTORS[selector] ?? null;
  const body = "0x" + calldata.slice(10);
  const args: CallInfo["args"] = {};
  if (fn === "grantRole" || fn === "revokeRole" || fn === "renounceRole") {
    if (body.length >= 2 + 128) {
      args.role = ROLE_NAMES[word(body, 0).toLowerCase()] ?? word(body, 0);
      args.account = addrOf(word(body, 1));
    }
  } else if (fn === "upgradeToAndCall" || fn === "setFeeRecipient") {
    if (body.length >= 2 + 64) args.address = addrOf(word(body, 0));
  } else if (fn === "setCurrencyAllowed") {
    if (body.length >= 2 + 128) {
      args.address = addrOf(word(body, 0));
      args.flag = numOf(word(body, 1)) !== 0n;
    }
  }
  return { selector, fn, args };
}

export const GET_ATTESTATION = "0xa3112a64"; // getAttestation(bytes32)

/** What a record says, read from the chain and not from the site. */
export interface Claim {
  creator: string;
  impactValue: bigint; // 18 decimals
  proofLevel: number;
  partner: string | null;
  sale: { maxEditions: bigint; minPriceUsd: bigint } | null; // price with 6 decimals; null before generation 5
}

/** EAS getAttestation(uid) -> the claim in its data. null = no such record, or not a shape we know. */
export function decodeClaim(answer: string, schemaUID: string): Claim | null {
  if (!isHex(answer) || answer.length < 2 + 64 * 12) return null;
  if (word(answer, 2).toLowerCase() !== schemaUID.toLowerCase()) return null; // 0: offset, 1: uid, 2: schema ... 10: data offset
  const lenIdx = 1 + Number(numOf(word(answer, 10))) / 32;
  if (!Number.isInteger(lenIdx) || lenIdx < 11 || lenIdx > 64) return null;
  const len = Number(numOf(word(answer, lenIdx)));
  const start = 2 + 64 * (lenIdx + 1);
  if (!Number.isSafeInteger(len) || len < 32 * 8 || answer.length < start + len * 2) return null;
  const d = "0x" + answer.slice(start, start + len * 2);
  const head = Number(numOf(word(d, 2))) / 32; // the first text starts right after the fixed part: 8 words, or 14 in generation 5
  if (head !== 8 && head !== 14) return null;
  const partner = addrOf(word(d, 6));
  return {
    creator: addrOf(word(d, 0)),
    impactValue: numOf(word(d, 1)),
    proofLevel: Number(numOf(word(d, 3))),
    partner: /^0x0{40}$/.test(partner) ? null : partner,
    sale: head === 14 ? { maxEditions: numOf(word(d, 8)), minPriceUsd: numOf(word(d, 9)) } : null,
  };
}

/**
 * The recorded minimum is half of the first approved price, rounded down. A record reused after a failed listing may be
 * listed higher (never lower), so only a sale below twice the minimum was not made by the site: that is what a stolen
 * signer key would do.
 */
export function soldAtApprovedPrice(total: bigint, amount: bigint, coinDecimals: number, minPriceUsd: bigint): boolean {
  if (amount === 0n || coinDecimals < 6) return false;
  const unit = amount * 10n ** BigInt(coinDecimals - 6);
  if (total % unit) return false;
  const price = total / unit;
  return price >= 2n * minPriceUsd || (minPriceUsd === 1n && price === 1n);
}

/** A number with `decimals` decimals as short text: 12.5, never 12.500000. */
export function decimal(v: bigint, decimals: number): string {
  const s = v.toString().padStart(decimals + 1, "0");
  const frac = s.slice(-decimals).slice(0, 6).replace(/0+$/, "");
  return s.slice(0, -decimals) + (frac ? "." + frac : "");
}

export interface ScheduledCall {
  id: string;
  target: string;
  delay: bigint;
  call: CallInfo;
}

export function decodeCallScheduled(log: RawLog): ScheduledCall | null {
  const d = log.data;
  if (!isHex(d) || d.length < 2 + 64 * 6) return null;
  const offset = Number(numOf(word(d, 2)));
  const lenWordIdx = offset / 32;
  if (!Number.isInteger(lenWordIdx) || lenWordIdx < 5) return null;
  const len = Number(numOf(word(d, lenWordIdx)));
  const start = 2 + 64 * (lenWordIdx + 1);
  const bytes = "0x" + d.slice(start, start + Math.min(len, 128) * 2);
  return {
    id: log.topics[1] ?? "",
    target: addrOf(word(d, 0)),
    delay: numOf(word(d, 4)),
    call: len >= 4 ? describeCall(bytes) : { selector: "0x", fn: null, args: {} },
  };
}

/** The reason text of ImpactWithdrawn, cut and stripped of control characters. */
export function decodeReason(data: string): string {
  if (!isHex(data) || data.length < 2 + 128) return "";
  const len = Number(numOf(word(data, 1)));
  if (!Number.isFinite(len) || len <= 0) return "";
  const hex = data.slice(2 + 128, 2 + 128 + Math.min(len, 200) * 2);
  const bytes = new Uint8Array(hex.length / 2 | 0);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  // eslint-disable-next-line no-control-regex
  return new TextDecoder().decode(bytes).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 120);
}
