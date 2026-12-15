// Sanctions check on wallets: the official US list (OFAC SDN file), downloaded by our own server once a day and kept in
// our database. Nothing is sent to a third party when a wallet is checked. A wallet on the list cannot buy and cannot be
// paid; the case is written to the action log. Nobody is banned or frozen automatically.
// The file is outside input: a size limit, a plain regular expression instead of a parser, every address validated and
// stored in lower case, and a download that fails or looks wrong never replaces the last good list.
import { desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { actionLog, sanctionedAddresses, sanctionsMeta } from "@rb/db/schema";
import type { DB } from "@rb/db";
import type { Network } from "./networks";
import { logAction } from "./action-log";

export const SDN_URL = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV";
export const MAX_BYTES = 30_000_000; // the file is about 6 MB
export const MIN_BYTES = 1_000_000;
export const MIN_ADDRESSES = 20; // the list has had well over 100 EVM-style addresses for years
export const SHRINK_LIMIT = 0.5; // a new list under half the size of the last good one is refused
export const STALE_MS = 7 * 24 * 3_600_000; // on a main network, no sale on a list older than this
export const REFRESH_MS = 20 * 3_600_000; // the job downloads again when the list is older than this

/** Ethereum-style addresses (ETH, USDT, USDC, ARB and the like) that the file lists as "Digital Currency Address - <coin> 0x…". */
export function parseSdnAddresses(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/Digital Currency Address - [A-Z0-9]{2,10} (0x[0-9a-fA-F]{40})(?![0-9a-fA-F])/g)) found.add(m[1].toLowerCase());
  return [...found];
}

export type Fetched = { ok: boolean; status: number; bytes: Uint8Array };
export type Fetcher = () => Promise<Fetched>;

const defaultFetcher: Fetcher = async () => {
  const res = await fetch(SDN_URL, { signal: AbortSignal.timeout(60_000), redirect: "follow" });
  if (!res.ok || !res.body) return { ok: false, status: res.status, bytes: new Uint8Array() };
  // Read in pieces and stop as soon as the limit is crossed, whatever the headers say (a compressed body can expand).
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return { ok: true, status: res.status, bytes: new Uint8Array(MAX_BYTES + 1) }; // the caller refuses it as too large
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return { ok: true, status: res.status, bytes };
};

export interface RefreshResult {
  ok: boolean;
  count?: number;
  error?: string;
}

async function noteAttempt(db: DB, error: string | null, at: Date) {
  await db.insert(sanctionsMeta).values({ id: 1, lastAttemptAt: at, lastError: error }).onConflictDoUpdate({ target: sanctionsMeta.id, set: { lastAttemptAt: at, lastError: error } });
}

/** Downloads the list and replaces the stored one in a single transaction, or leaves the stored one untouched. */
export async function refreshSanctions(db: DB, fetcher: Fetcher = defaultFetcher, now = new Date(), limits = { minBytes: MIN_BYTES, minAddresses: MIN_ADDRESSES }): Promise<RefreshResult> {
  const fail = async (error: string): Promise<RefreshResult> => {
    await noteAttempt(db, error, now).catch(() => undefined);
    return { ok: false, error };
  };
  let got: Fetched;
  try {
    got = await fetcher();
  } catch (e) {
    return fail(`download failed: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`);
  }
  if (!got.ok) return fail(`download refused (status ${got.status})`);
  if (got.bytes.length > MAX_BYTES) return fail("the file is larger than the limit");
  if (got.bytes.length < limits.minBytes) return fail(`the file is suspiciously small (${got.bytes.length} bytes)`);
  const addresses = parseSdnAddresses(new TextDecoder("utf-8", { fatal: false }).decode(got.bytes));
  if (addresses.length < limits.minAddresses) return fail(`only ${addresses.length} addresses found; the format may have changed`);

  // One replacement at a time (the hourly job and the manual command may overlap); the shrink check reads the previous
  // count under the same lock, so the stored list is always exactly one accepted download.
  const shrunk = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7340211)`);
    const [meta] = await tx.select({ n: sanctionsMeta.addressCount }).from(sanctionsMeta).where(eq(sanctionsMeta.id, 1)).limit(1);
    if (meta?.n && addresses.length < meta.n * SHRINK_LIMIT) return meta.n;
    await tx.delete(sanctionedAddresses).where(notInArray(sanctionedAddresses.address, addresses));
    for (let i = 0; i < addresses.length; i += 500) {
      await tx.insert(sanctionedAddresses).values(addresses.slice(i, i + 500).map((address) => ({ address }))).onConflictDoNothing();
    }
    await tx
      .insert(sanctionsMeta)
      .values({ id: 1, loadedAt: now, addressCount: addresses.length, listBytes: got.bytes.length, lastAttemptAt: now, lastError: null })
      .onConflictDoUpdate({ target: sanctionsMeta.id, set: { loadedAt: now, addressCount: addresses.length, listBytes: got.bytes.length, lastAttemptAt: now, lastError: null } });
    return null;
  });
  if (shrunk) return fail(`the list shrank from ${shrunk} to ${addresses.length} addresses; kept the last good list`);
  return { ok: true, count: addresses.length };
}

export async function listStatus(db: DB): Promise<{ loadedAt: Date | null; count: number; lastError: string | null }> {
  const [m] = await db.select().from(sanctionsMeta).where(eq(sanctionsMeta.id, 1)).limit(1);
  return { loadedAt: m?.loadedAt ?? null, count: m?.addressCount ?? 0, lastError: m?.lastError ?? null };
}

export async function sanctionedAmong(db: DB, wallets: string[]): Promise<string[]> {
  const w = [...new Set(wallets.map((x) => x.toLowerCase()))];
  if (!w.length) return [];
  return (await db.select({ a: sanctionedAddresses.address }).from(sanctionedAddresses).where(inArray(sanctionedAddresses.address, w))).map((r) => r.a);
}

export interface Party {
  role: string; // buyer, payout, partner
  wallet: string | null | undefined;
}
export interface Refusal {
  status: number;
  error: string;
}

/**
 * Whether a deal may go on. A listed wallet refuses it (neutral words, one line in the action log). On a main network a
 * list that was never loaded or is older than 7 days refuses it too; a test network keeps selling whatever the list's age.
 */
export async function sanctionsGate(db: DB, net: Pick<Network, "chain">, parties: Party[], now = new Date()): Promise<Refusal | null> {
  const named = parties.filter((p): p is { role: string; wallet: string } => !!p.wallet && !/^0x0{40}$/i.test(p.wallet));
  const hits = await sanctionedAmong(db, named.map((p) => p.wallet));
  if (hits.length) {
    for (const p of named.filter((x) => hits.includes(x.wallet.toLowerCase()))) {
      await logAction(db, null, { action: "sanctions_hit", objectType: "wallet", objectId: p.wallet.toLowerCase(), wallet: p.wallet.toLowerCase(), note: `${p.role} wallet is on the OFAC list (network ${net.chain.id})` });
    }
    return { status: 403, error: "this purchase cannot be completed" };
  }
  if (!net.chain.testnet) {
    const s = await listStatus(db);
    if (!s.loadedAt || now.getTime() - s.loadedAt.getTime() > STALE_MS) {
      // One line an hour, not one per request.
      const [last] = await db.select({ at: actionLog.createdAt }).from(actionLog).where(eq(actionLog.action, "sanctions_stale")).orderBy(desc(actionLog.createdAt)).limit(1);
      if (!last || now.getTime() - last.at.getTime() > 3_600_000) {
        await logAction(db, null, { action: "sanctions_stale", objectType: "network", objectId: String(net.chain.id), note: s.loadedAt ? `list loaded ${s.loadedAt.toISOString()}` : "list never loaded" });
      }
      return { status: 503, error: "purchases are paused for a routine check, try again later" };
    }
  }
  return null;
}
