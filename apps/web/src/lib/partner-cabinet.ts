// Everything a partner's cabinet shows, read only. Server only; the caller has already checked that the signed-in
// wallet is an active member of this partner (lib/partner-members.ts).
// Money: what the partner received is read from the purchase record, never calculated from prices or shares. A
// purchase counts when it is of an impact attached to this partner (or detached from it by an admin) and the sale
// contract paid one of this partner's wallets in it.
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { formatUnits } from "viem";
import { actionLog, editionEvents, impactSubmissions, listings, organizations, partnerConfirmations, partnerRequests, partners, withdrawalRequests } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { networkByChainId } from "./networks";
import { contractGenerationOf } from "./revision4";
import { recordedCurrency, tokenGeneration } from "./purchase-record/contracts";
import { partnerState, type PartnerState } from "./partner-public";
import { membersOf, type Member } from "./partner-members";
import { sdgNumbers } from "./sdg";
import { termsText } from "./partner-terms";
import { claimsOf, type CabinetClaim } from "./partner-claims-list";
import { confirmationKind } from "./partner-claim";
import { settleWallets, walletView, type WalletView } from "./partner-wallet";

export type ImpactStatus = "sale" | "sold" | "paused" | "withdrawn" | "removed";

export interface CoinAmount {
  symbol: string;
  amount: string; // exact, at least four decimals
}

export interface CabinetImpact {
  submissionId: string;
  title: string;
  creator: string;
  domain: string | null;
  sdgs: number[];
  status: ImpactStatus;
  why: string | null;
  record: string | null; // the partner's own record read at approval, e.g. "Cleanup 41 found"
  proof: number | null; // 1..4; not shown once withdrawn
  sold: number | null; // editions bought; null when the purchase record cannot be read
  maxEditions: number;
  received: CoinAmount[] | null;
}

export interface CabinetPurchase {
  date: string;
  title: string;
  submissionId: string;
  editions: number;
  amount: string;
  symbol: string;
  wallet: string;
  txUrl: string | null;
}

export interface CabinetSales {
  purchases: CabinetPurchase[]; // newest first
  totals: CoinAmount[];
  months: { symbol: string; total: string; months: { month: string; amount: string; part: number }[] }[];
  editions: number;
}

export interface Cabinet {
  partner: {
    id: string;
    name: string;
    logoPath: string | null;
    state: PartnerState | "waiting";
    feeBps: number;
    payoutAddress: string;
    publicPath: string | null;
    endedAt: string | null;
    stoppedAt: string | null; // when an admin stopped the sales
    changed: { by: string | null; byWallet: string | null; at: string | null; reason: string | null; byPartner: boolean } | null; // who put it in its present state (closed, suspended, ended), when and why
    endAsk: { by: string; byWallet: string; at: string; reason: string | null } | null; // the owner's open ask to end the partnership
    walletUrl: string | null;
    walletExplorer: string | null;
  };
  withdrawn: number; // false claims that were withdrawn, counted from the impacts below
  impacts: CabinetImpact[];
  claims: CabinetClaim[]; // name this partner and are not listed with it
  records: boolean; // the partner's own record answers, so its team is not asked
  inviteLink: string | null; // /tokenize with this partner preselected, while it takes new impacts
  onSale: number;
  sales: CabinetSales | null; // null: the purchase record cannot be read, so no number is shown
  members: Member[];
  signed: { name: string; at: string; wallet: string; termsVersion: number; text: string } | null; // the accepted terms
  safeSince: string | null; // the payout wallet is the Safe named at acceptance
  profile: { publishedAt: string | null; description: string | null; website: string | null; countries: string[]; checksText: string | null; pending: { description: string; website: string | null; countries: string[]; checksText: string | null; sentBy: string; sentAt: string; refused: { by: string | null; at: string; reason: string } | null } | null };
  payout: WalletView; // the payout wallet, a change that waits, the wallets it replaced
}

const lower = (s: string) => s.toLowerCase();

/** The exact amount in the coin's units, with at least four decimals. */
export function coinText(units: bigint, decimals: number): string {
  const [whole, part = ""] = formatUnits(units, decimals).split(".");
  return `${whole}.${part.padEnd(4, "0")}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
const monthName = (key: string) => `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`;
const shortDay = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;

type Paid = { symbol: string; decimals: number; units: bigint };
const addTo = (map: Map<string, Paid>, p: Paid) => {
  const key = `${p.symbol}:${p.decimals}`;
  map.set(key, { ...p, units: (map.get(key)?.units ?? 0n) + p.units });
};
const amounts = (map: Map<string, Paid>): CoinAmount[] => [...map.values()].map((p) => ({ symbol: p.symbol, amount: coinText(p.units, p.decimals) }));

/** Listing ids an admin detached from this partner (old-generation impacts only), from the action log. */
async function detachedListingIds(db: DB, partnerId: string): Promise<string[]> {
  const lines = await db.select({ objectId: actionLog.objectId, before: actionLog.before }).from(actionLog).where(and(eq(actionLog.action, "partner_detach"), eq(actionLog.result, "done")));
  return lines.filter((l) => (l.before as { partnerId?: string } | null)?.partnerId === partnerId && l.objectId).map((l) => l.objectId as string);
}

export async function loadCabinet(db: DB, partnerId: string): Promise<Cabinet | null> {
  await settleWallets(db, partnerId); // a confirmed change whose 48 hours have passed starts now
  const [p] = await db.select().from(partners).where(eq(partners.id, partnerId)).limit(1);
  if (!p) return null;
  const state: PartnerState | "waiting" = partnerState(p) ?? "waiting";

  const [ask] = await db.select().from(partnerRequests).where(and(eq(partnerRequests.partnerId, partnerId), eq(partnerRequests.kind, "end"), eq(partnerRequests.status, "open"))).limit(1);

  // The partner's own records that were read at approval (none is kept for a record that was not found).
  const records = new Map(
    (await db.select({ id: partnerConfirmations.submissionId, ref: partnerConfirmations.sourceRef }).from(partnerConfirmations).where(and(eq(partnerConfirmations.partnerId, partnerId), eq(partnerConfirmations.kind, "machine")))).map((r) => [r.id, String((r.ref as { id?: unknown } | null)?.id ?? "")]),
  );
  const noun = p.workNoun ?? "record";

  const detached = await detachedListingIds(db, partnerId);
  const rows = await db
    .select({ l: listings, title: impactSubmissions.title, domain: impactSubmissions.domain, tags: impactSubmissions.frameworkTags, proofLevel: impactSubmissions.proofLevel, creator: organizations.name })
    .from(listings)
    .innerJoin(impactSubmissions, eq(listings.submissionId, impactSubmissions.id))
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .where(detached.length ? or(eq(listings.partnerId, partnerId), inArray(listings.id, detached)) : eq(listings.partnerId, partnerId))
    .orderBy(desc(listings.createdAt));

  // An open withdrawal request holds a sale. Who filed it decides what the partner is told.
  const openAsks = new Map(
    rows.length
      ? (await db.select({ listingId: withdrawalRequests.listingId, wallet: withdrawalRequests.requestedWallet }).from(withdrawalRequests).where(and(inArray(withdrawalRequests.listingId, rows.map((r) => r.l.id)), inArray(withdrawalRequests.status, ["open", "approving"])))).map((r) => [r.listingId, r.wallet] as const)
      : [],
  );

  const wallets = new Set([lower(p.payoutAddress), ...rows.flatMap((r) => (r.l.partnerId === partnerId && r.l.partnerPayout ? [lower(r.l.partnerPayout)] : []))]);

  // Every purchase of these tokens. A recording problem, or a row not yet completed with its partner share, means no
  // numbers at all rather than wrong ones.
  let events: (typeof editionEvents.$inferSelect)[] | null = [];
  if (rows.length) {
    try {
      events = await db
        .select()
        .from(editionEvents)
        .where(and(eq(editionEvents.kind, "bought"), or(...rows.map((r) => and(eq(editionEvents.chainId, r.l.chainId), eq(editionEvents.tokenId, String(r.l.tokenId)))))))
        .orderBy(desc(editionEvents.blockTime), desc(editionEvents.blockNumber), desc(editionEvents.logIndex));
    } catch {
      events = null;
    }
  }
  const complete = events !== null && events.every((e) => e.partnerPaid !== null);

  const purchases: CabinetPurchase[] = [];
  const totals = new Map<string, Paid>();
  const byMonth = new Map<string, bigint>(); // `${coin}|${month}`
  let editions = 0;
  const impacts: CabinetImpact[] = [];
  const dated: { time: number; row: CabinetPurchase }[] = [];

  for (const r of rows) {
    const l = r.l;
    const mine = (events ?? []).filter((e) => e.chainId === l.chainId && String(e.tokenId) === String(l.tokenId) && tokenGeneration(e.chainId, e.tokenContract) === l.contractGeneration);
    const received = new Map<string, Paid>();
    for (const e of mine) {
      if (!e.partnerWallet || !wallets.has(lower(e.partnerWallet)) || !e.partnerPaid || !e.currency) continue;
      const units = BigInt(String(e.partnerPaid));
      if (units === 0n) continue;
      const coin = recordedCurrency(e.chainId, e.currency);
      const paid = { symbol: coin?.symbol ?? "units", decimals: coin?.decimals ?? 0, units };
      addTo(received, paid);
      addTo(totals, paid);
      const month = `${paid.symbol}:${paid.decimals}|${monthKey(e.blockTime)}`;
      byMonth.set(month, (byMonth.get(month) ?? 0n) + units);
      editions += Number(e.amount);
      const explorer = networkByChainId(e.chainId)?.chain.blockExplorers?.default.url;
      dated.push({
        time: e.blockTime.getTime(),
        row: { date: e.blockTime.toISOString(), title: r.title, submissionId: l.submissionId, editions: Number(e.amount), amount: coinText(units, paid.decimals), symbol: paid.symbol, wallet: lower(e.partnerWallet), txUrl: explorer ? `${explorer}/tx/${e.txHash}` : null },
      });
    }

    // The edition count does not depend on the partner share, so it shows even while shares are being read again.
    const sold = events ? Math.min(l.maxEditions, mine.reduce((n, e) => n + Number(e.amount), 0)) : null;
    const net = networkByChainId(l.chainId);
    let status: ImpactStatus = "sale";
    let why: string | null = null;
    if (l.partnerId !== partnerId) [status, why] = ["removed", "By Regen Bazaar"];
    else if (l.withdrawnAt) [status, why] = ["withdrawn", l.withdrawnReason];
    else if (sold !== null && sold >= l.maxEditions) status = "sold";
    else if (!l.active) [status, why] = ["paused", l.pausedByCreatorAt ? "Stopped by the impact creator" : l.pausedByRequestAt ? (openAsks.get(l.id)?.toLowerCase() === l.beneficiary.toLowerCase() ? "The impact creator asked to withdraw it" : "A validator asked for a review") : state === "suspended" ? `Regen Bazaar stopped your sales${p.stateAt ? ` on ${shortDay(p.stateAt)}` : ""}` : "Paused by Regen Bazaar"];
    else if (!net || l.contractGeneration !== contractGenerationOf(net)) [status, why] = ["paused", "Listed on the previous contracts"];
    else if (state === "suspended") [status, why] = ["paused", `Regen Bazaar stopped your sales${p.stateAt ? ` on ${shortDay(p.stateAt)}` : ""}`];
    const level = /^P([1-4])$/.exec(r.proofLevel ?? "");
    impacts.push({
      submissionId: l.submissionId,
      record: records.get(l.submissionId) ? `${noun[0].toUpperCase()}${noun.slice(1)} ${records.get(l.submissionId)} found` : null,
      title: r.title,
      creator: r.creator,
      domain: r.domain,
      sdgs: sdgNumbers((r.tags as { sdg?: unknown } | null)?.sdg),
      status,
      why,
      proof: status === "withdrawn" || !level ? null : Number(level[1]),
      sold,
      maxEditions: l.maxEditions,
      received: complete ? amounts(received) : null,
    });
  }
  purchases.push(...dated.sort((a, b) => b.time - a.time).map((d) => d.row));

  // Every coin gets the same month rows, so they line up; a month without income reads 0.
  const monthKeys = [...new Set([...byMonth.keys()].map((k) => k.slice(k.indexOf("|") + 1)))].sort();
  const months = [...totals.entries()].map(([coin, t]) => {
    const own = monthKeys.map((key) => ({ key, units: byMonth.get(`${coin}|${key}`) ?? 0n }));
    const max = own.reduce((m, x) => (x.units > m ? x.units : m), 1n);
    return { symbol: t.symbol, total: coinText(t.units, t.decimals), months: own.map((x) => ({ month: monthName(x.key), amount: x.units ? coinText(x.units, t.decimals) : "0", part: Number((x.units * 1000n) / max) / 10 })) };
  });

  const explorer = networkByChainId(rows[0]?.l.chainId ?? 421614)?.chain.blockExplorers?.default;
  return {
    partner: {
      id: p.id,
      name: p.name,
      logoPath: p.logoPath,
      state,
      feeBps: p.feeBps,
      payoutAddress: p.payoutAddress,
      publicPath: p.public && p.slug && partnerState(p) ? `/partners/${p.slug}` : null,
      endedAt: p.endedAt?.toISOString() ?? null,
      stoppedAt: state === "suspended" ? (p.stateAt?.toISOString() ?? null) : null,
      changed: state === "closed" || state === "suspended" || state === "ended" ? { by: p.stateByName, byWallet: p.stateBy, at: p.stateAt?.toISOString() ?? null, reason: p.stateReason, byPartner: p.stateSource === "partner" } : null,
      endAsk: ask && state !== "ended" ? { by: ask.askedByName, byWallet: ask.askedBy, at: ask.createdAt.toISOString(), reason: ask.reason } : null,
      walletUrl: explorer ? `${explorer.url}/address/${p.payoutAddress}` : null,
      walletExplorer: explorer?.name ?? null,
    },
    withdrawn: impacts.filter((i) => i.status === "withdrawn").length,
    impacts,
    claims: await claimsOf(db, partnerId, impacts.map((i) => i.submissionId)),
    records: confirmationKind(p) === "machine",
    inviteLink: p.public && p.slug && p.active && p.status === "active" ? `/tokenize?partner=${p.slug}` : null,
    onSale: impacts.filter((i) => i.status === "sale").length,
    sales: complete ? { purchases, totals: amounts(totals), months, editions } : null,
    members: await membersOf(db, partnerId),
    signed: p.accepted ? { name: p.accepted.name, at: p.accepted.at, wallet: p.accepted.wallet, termsVersion: p.accepted.termsVersion, text: termsText(p.feeBps) } : null,
    profile: { publishedAt: (await db.select({ at: actionLog.createdAt }).from(actionLog).where(and(eq(actionLog.objectId, partnerId.toLowerCase()), eq(actionLog.action, "partner_profile_approve"))).orderBy(desc(actionLog.createdAt)).limit(1))[0]?.at.toISOString() ?? null, description: p.description, website: p.website, countries: p.countries ?? [], checksText: p.checksText, pending: p.pendingProfile ? { ...p.pendingProfile, sentBy: p.pendingProfile.sentByName } : null },
    payout: (await walletView(db, partnerId))!,
    safeSince: p.accepted?.walletKind === "safe" && lower(p.accepted.payoutWallet) === lower(p.payoutAddress) ? p.accepted.at : null,
  };
}
