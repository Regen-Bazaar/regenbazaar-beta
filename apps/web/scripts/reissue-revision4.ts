// Re-issue the unsold-on-the-new-contracts listings of one network on revision 4 (contract-revision.md, work plan
// step 8: "Close or re-issue old listings"; owner 16.11.2026: test data, fresh deploy, old tokens stay as archive).
// Each active generation-3 listing gets a new ImpactClaim v2 attestation, a new token id on the new contract,
// its price restated in USD (USD_PRICE_DECIMALS) and contract_generation 4. Editions already sold on the old
// contract stay there; the re-issued impact starts with all its editions on the new one.
//
//   node --import tsx scripts/reissue-revision4.ts arbitrum-sepolia          dry run: what would change
//   node --import tsx scripts/reissue-revision4.ts arbitrum-sepolia --yes    attest and update, one listing at a time
//
// Needs DATABASE_URL and ATTESTER_PRIVATE_KEY. Safe to re-run: generation-4 listings are skipped.
import { and, eq, sql } from "drizzle-orm";
import { formatUnits, parseUnits, zeroAddress } from "viem";
import { createPostgresDb } from "@rb/db";
import { impactSubmissions, listings, partners } from "@rb/db/schema";
import { NATIVE, USD_PRICE_DECIMALS, getNetwork, isNetworkKey, usdPerUnit, type SaleCurrency } from "../src/lib/networks.ts";
import { attestImpact, ivToWei, type ImpactClaimV2Extra } from "../src/lib/onchain.ts";

type Hex = `0x${string}`;

const [key, flag] = process.argv.slice(2);
if (!key || !isNetworkKey(key)) {
  console.error("usage: reissue-revision4.ts <network-key> [--yes]");
  process.exit(2);
}
const net = getNetwork(key);
if (net.primarySaleVersion !== 3) {
  console.error(`${key} is not switched to revision 4 (primarySaleVersion ${net.primarySaleVersion})`);
  process.exit(2);
}
const apply = flag === "--yes";
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}
const { db, client } = createPostgresDb(url);

function oldCurrency(address: string): SaleCurrency | undefined {
  const a = address.toLowerCase();
  const known = [net.saleCurrency, ...(net.saleCurrencies ?? [])].find((c) => c.address.toLowerCase() === a);
  // Earlier Arbitrum Sepolia listings were priced in the TestUSDG stand-in (6 decimals, 1 USD).
  if (!known && a === "0x738b0c655e050320764ea1a7191bea226b053410") return { address: address as Hex, symbol: "tUSDG", decimals: 6 };
  return known;
}

try {
  const old = await db
    .select()
    .from(listings)
    .where(and(eq(listings.chainId, net.chain.id), eq(listings.active, true), eq(listings.contractGeneration, 3)))
    .orderBy(listings.tokenId);
  const [{ m }] = await db
    .select({ m: sql<string>`coalesce(max(${listings.tokenId}), 0)` })
    .from(listings)
    .where(eq(listings.chainId, net.chain.id));
  const floor = BigInt(net.tokenIdFloor ?? 0);
  let next = (BigInt(m ?? "0") > floor ? BigInt(m ?? "0") : floor) + 1n;
  console.log(JSON.stringify({ network: key, toReissue: old.length, apply, firstNewTokenId: next.toString() }));

  for (const l of old) {
    const [s] = await db.select().from(impactSubmissions).where(eq(impactSubmissions.id, l.submissionId)).limit(1);
    if (!s?.ivValue) throw new Error(`listing ${l.id}: submission missing or unscored`);
    if (ivToWei(s.ivValue) !== BigInt(l.totalIvWei)) throw new Error(`listing ${l.id}: Impact Value differs from the listing`);
    const coin = oldCurrency(l.currency);
    if (!coin) throw new Error(`listing ${l.id}: unknown price currency ${l.currency}`);
    const usd = Number(formatUnits(BigInt(l.pricePerEdition), coin.decimals)) * usdPerUnit(coin);
    const priceUsd = parseUnits(usd.toFixed(USD_PRICE_DECIMALS), USD_PRICE_DECIMALS);
    let partnerWallet = zeroAddress as Hex;
    if (l.partnerId) {
      const [p] = await db.select().from(partners).where(eq(partners.id, l.partnerId)).limit(1);
      if (!p) throw new Error(`listing ${l.id}: partner not found`);
      partnerWallet = p.payoutAddress as Hex;
    }
    const proof = s.methodologyVersion === "v0.2" && s.proofLevel ? Number(String(s.proofLevel).slice(1)) : 0;
    const extra: ImpactClaimV2Extra = {
      proofLevel: proof,
      methodologyVersion: s.methodologyVersion ?? "v0.1",
      validator: zeroAddress, // the approving validator of the original listing is not recorded on it
      partner: partnerWallet,
      transferable: true,
    };
    const tokenId = next++;
    const plan = { listing: l.id, oldTokenId: String(l.tokenId), tokenId: tokenId.toString(), oldPrice: `${l.pricePerEdition} ${coin.symbol}`, priceUsd: priceUsd.toString() };
    if (!apply) {
      console.log(JSON.stringify({ ...plan, dryRun: true }));
      continue;
    }
    const { uid, txHash } = await attestImpact(net, l.beneficiary as Hex, s.ivValue, l.metadataUri, extra);
    const updated = await db
      .update(listings)
      .set({ tokenId: tokenId.toString(), easUid: uid, currency: NATIVE, pricePerEdition: priceUsd.toString(), contractGeneration: 4, nonce: 0, firstSaleAt: null, partnerPayout: l.partnerId ? partnerWallet : null })
      .where(and(eq(listings.id, l.id), eq(listings.contractGeneration, 3)))
      .returning({ id: listings.id });
    console.log(JSON.stringify({ ...plan, easUid: uid, attestTx: txHash, updated: updated.length === 1 }));
  }
} finally {
  await client.end();
}
