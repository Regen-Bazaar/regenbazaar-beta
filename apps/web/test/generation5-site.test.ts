// Site rules of contract generation 5 that need a database but no chain: a retry reuses the attestation, recording
// again only after the old record is withdrawn, token numbers kept as exact text, no EAS revoke, the 24-hour start.
// Chain calls are fakes. In-memory Postgres (PGlite).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { zeroAddress } from "viem";

delete process.env.DATABASE_URL;
process.env.PGLITE_DIR = "memory://";

const { getDb, getDemoOrgId } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { getNetwork, listingPriceUnit } = await import("../src/lib/networks");
const { recordOrReuse, unlistedAttestation } = await import("../src/lib/generation5-register");
const { saleGate, tokenIdFromUid, G5_ERRORS, explainSaleError } = await import("../src/lib/generation5");
const { contractGenerationOf } = await import("../src/lib/revision4");
const { fileRequest, decideRequest } = await import("../src/lib/withdrawals");
type SaleTermsOnChain = import("../src/lib/onchain").SaleTermsOnChain;
type Hex = `0x${string}`;

const db = await getDb();
const net = { ...getNetwork("celo-sepolia"), primarySaleVersion: 4 as const }; // a generation 5 copy; no real network has one yet
const CREATOR = "0x1111111111111111111111111111111111111111" as Hex;
const PARTNER = "0x5555555555555555555555555555555555555555" as Hex;
const DAY = 86_400;

beforeEach(async () => {
  await db.execute(sql`delete from withdrawal_requests`);
  await db.execute(sql`delete from action_log`);
  await db.execute(sql`delete from listings`);
  await db.execute(sql`delete from impact_attestations`);
});

async function submission() {
  const [s] = await db.insert(schema.impactSubmissions).values({ orgId: await getDemoOrgId(db), title: "G5", description: "x", status: "pending_verification", ivValue: "100" }).returning();
  return s.id;
}

let counter = 0;
const uidOf = (n: number) => ("0x" + n.toString(16).padStart(2, "0").repeat(32)) as Hex;
function chain(o: { withdrawn?: boolean; creator?: Hex; minPriceUsd?: bigint } = {}) {
  const calls = { attest: 0, saleTerms: 0 };
  const made: { uid: Hex; terms: { minPriceUsd: bigint; partnerFeeBps: number; maxEditions: number } }[] = [];
  return {
    calls,
    made,
    ops: {
      attest: async (_n: unknown, _ngo: Hex, _iv: string, _uri: string, extra: { terms: { minPriceUsd: bigint; partnerFeeBps: number; maxEditions: number } }) => {
        calls.attest++;
        counter++;
        made.push({ uid: uidOf(counter + 16), terms: extra.terms });
        return { uid: uidOf(counter + 16), txHash: uidOf(counter + 99), attestedAt: 1_800_000_000 };
      },
      saleTerms: async (_n: unknown, uid: Hex): Promise<SaleTermsOnChain> => {
        calls.saleTerms++;
        const m = made.find((x) => x.uid === uid);
        return {
          creator: o.creator ?? CREATOR,
          partner: PARTNER,
          partnerFeeBps: m?.terms.partnerFeeBps ?? 500,
          minPriceUsd: o.minPriceUsd ?? m?.terms.minPriceUsd ?? 5_000_000n,
          maxEditions: BigInt(m?.terms.maxEditions ?? 100),
          minted: 0n,
          onSaleFrom: 1_800_000_000 + DAY,
          withdrawn: o.withdrawn ?? false,
        };
      },
    },
  };
}
const input = (priceUsd6: bigint) => ({
  creator: CREATOR,
  ivDecimal: "100",
  metadataURI: "ipfs://first",
  priceUsd6,
  claim: { proofLevel: 2, methodologyVersion: "v0.2", validator: zeroAddress as Hex, partner: PARTNER, transferable: true },
  terms: { maxEditions: 100, partnerFeeBps: 500, royaltyBps: 250, resaleFeeBps: 250, resalePartnerBps: 250 },
});

test("a record is written to the database before its listing, and the minimum is half the listing price", async () => {
  const id = await submission();
  const c = chain();
  const rec = await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never);
  assert.equal(rec.reused, false);
  assert.equal(rec.stored.terms.minPriceUsd, "5000000");
  const rows = await db.select().from(schema.impactAttestations).where(eq(schema.impactAttestations.submissionId, id));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].easUid, rec.uid);
});

test("a retry after a failed listing reuses the attestation and attests nothing new", async () => {
  const id = await submission();
  const c = chain();
  const first = await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never);
  // the listing was never written: the retry comes with another metadata link (new signature) and the same price
  const retry = await recordOrReuse(db, net, id, { ...input(10_000_000n), metadataURI: "ipfs://second" }, c.ops as never);
  assert.equal(c.calls.attest, 1, "no second attestation");
  assert.equal(retry.reused, true);
  assert.equal(retry.uid, first.uid);
  assert.equal(retry.stored.metadataURI, "ipfs://first", "the listing keeps what was attested");
});

test("once its listing exists, the record is not offered for reuse", async () => {
  const id = await submission();
  const c = chain();
  const rec = await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never);
  await db.insert(schema.listings).values({
    submissionId: id, chainId: net.chain.id, tokenId: tokenIdFromUid(rec.uid), totalIvWei: "1", maxEditions: 100, pricePerEdition: "10000000", currency: zeroAddress,
    beneficiary: CREATOR, easUid: rec.uid, metadataUri: "ipfs://first", contractGeneration: 5,
  });
  assert.equal(await unlistedAttestation(db, net.chain.id, id), null);
});

test("a reused record refuses a listing price that fell below its minimum", async () => {
  const id = await submission();
  const c = chain();
  await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never);
  await assert.rejects(() => recordOrReuse(db, net, id, input(4_999_999n), c.ops as never), /below the minimum already recorded/);
  assert.equal(c.calls.attest, 1);
});

test("a reused record refuses an approval whose partner changed since it was recorded", async () => {
  const id = await submission();
  const c = chain();
  await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never);
  const other = input(10_000_000n);
  await assert.rejects(
    () => recordOrReuse(db, net, id, { ...other, claim: { ...other.claim, partner: zeroAddress as Hex }, terms: { ...other.terms, partnerFeeBps: 0, resalePartnerBps: 0 } }, c.ops as never),
    /partner of this impact changed/,
  );
  assert.equal(c.calls.attest, 1);
});

test("a record the chain holds differently is never listed", async () => {
  const id = await submission();
  const wrongCreator = chain({ creator: "0x2222222222222222222222222222222222222222" });
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), wrongCreator.ops as never), /cannot be sold: the chain holds another payout wallet/);
  // the attestation stays on record, and the next try refuses it too instead of attesting a second one
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), wrongCreator.ops as never), /cannot be used/);
  assert.equal(wrongCreator.calls.attest, 1);
});

test("recording again is possible only once the old record is marked withdrawn", async () => {
  const id = await submission();
  const live = chain();
  const old = await recordOrReuse(db, net, id, input(10_000_000n), live.ops as never);
  assert.equal((await recordOrReuse(db, net, id, input(10_000_000n), live.ops as never)).reused, true, "not withdrawn: reused, never a second record");
  assert.equal(live.calls.attest, 1);
  // the old record is now marked withdrawn on the chain (by the Safe, say); only that one is
  const after = chain();
  const ops = { ...after.ops, saleTerms: async (n: unknown, uid: Hex) => ({ ...(await after.ops.saleTerms(n, uid)), withdrawn: uid === old.uid }) };
  const again = await recordOrReuse(db, net, id, input(10_000_000n), ops as never);
  assert.equal(again.reused, false);
  assert.notEqual(again.uid, old.uid);
  assert.equal(after.calls.attest, 1);
});

test("terms the sale contract would refuse are stopped before the chain is touched", async () => {
  const id = await submission();
  const c = chain();
  await assert.rejects(() => recordOrReuse(db, net, id, { ...input(10_000_000n), terms: { ...input(1n).terms, partnerFeeBps: 1500 } }, c.ops as never));
  await assert.rejects(() => recordOrReuse(db, net, id, { ...input(10_000_000n), claim: { ...input(1n).claim, partner: zeroAddress } }, c.ops as never), /partner share needs a partner/);
  assert.equal(c.calls.attest, 0);
});

test("token numbers of 78 digits are stored and read back as exact text", async () => {
  const id = await submission();
  const uid = ("0x" + "ff".repeat(32)) as Hex;
  const token = tokenIdFromUid(uid);
  assert.equal(token.length, 78);
  const [l] = await db
    .insert(schema.listings)
    .values({ submissionId: id, chainId: net.chain.id, tokenId: token, totalIvWei: "1", maxEditions: 100, pricePerEdition: "1", currency: zeroAddress, beneficiary: CREATOR, easUid: uid, metadataUri: "ipfs://x", contractGeneration: 5 })
    .returning();
  assert.equal(String(l.tokenId), token);
  const [again] = await db.select().from(schema.listings).where(eq(schema.listings.id, l.id));
  assert.equal(String(again.tokenId), token);
});

test("generation 5 is its own generation and prices in USD", () => {
  assert.equal(contractGenerationOf(net), 5);
  assert.deepEqual(listingPriceUnit(net, 5), { decimals: 6, symbol: "USD" });
});

test("sale gate: no sale before the 24 hours, none when withdrawn on the chain, none below the minimum", () => {
  const start = 1_800_000_000 + DAY;
  const l = { onSaleFrom: new Date(start * 1000), minPriceUsd: "5000000", pricePerEdition: "10000000" };
  const chainOk = { withdrawn: false, onSaleFrom: start };
  assert.equal(saleGate(l, chainOk, start - 1)?.error, G5_ERRORS.NotOnSaleYet, "23 h 59 min 59 s after the record");
  assert.equal(saleGate(l, chainOk, start), null, "open at 24 h");
  assert.equal(saleGate(l, { ...chainOk, withdrawn: true }, start + 10)?.error, "this impact was withdrawn");
  assert.equal(saleGate({ ...l, pricePerEdition: "4999999" }, chainOk, start + 10)?.error, G5_ERRORS.BelowMinPrice);
  assert.equal(saleGate({ ...l, minPriceUsd: null }, chainOk, start + 10)?.error, G5_ERRORS.BelowMinPrice, "no recorded minimum: never sold");
  // the later start wins, so a database value that is too early never opens sales before the chain does
  assert.equal(saleGate({ ...l, onSaleFrom: new Date((start - 5000) * 1000) }, chainOk, start - 1)?.status, 409);
});

test("contract errors are translated for the buyer", () => {
  assert.match(explainSaleError("execution reverted: NotOnSaleYet()"), /24 hours/);
  assert.equal(explainSaleError("user rejected the request"), "user rejected the request");
});

test("withdrawing a generation 5 impact marks it withdrawn and sends no EAS revoke", async () => {
  const id = await submission();
  const [l] = await db
    .insert(schema.listings)
    .values({ submissionId: id, chainId: net.chain.id, tokenId: tokenIdFromUid(uidOf(7)), totalIvWei: "1", maxEditions: 100, pricePerEdition: "10000000", currency: zeroAddress, beneficiary: CREATOR, easUid: uidOf(7), metadataUri: "ipfs://x", contractGeneration: 5 })
    .returning();
  const resolve = (chainId: number) => (chainId === net.chain.id ? net : undefined);
  const validator = { userId: null, wallet: "0x00000000000000000000000000000000000000a1", name: "V", role: "validator" as const, via: "session" as const };
  const admin = { userId: null, wallet: "0x00000000000000000000000000000000000000a2", name: "A", role: "admin" as const, via: "session" as const };
  assert.equal((await fileRequest(db, validator, { listingId: l.id, reason: "photos are from another project" }, resolve)).status, 201);
  const [r] = await db.select().from(schema.withdrawalRequests);
  const calls = { withdraw: 0, revoke: 0 };
  const ops = {
    sendWithdraw: async () => (calls.withdraw++, ("0x" + "a".repeat(64)) as Hex),
    sendRevoke: async () => (calls.revoke++, ("0x" + "b".repeat(64)) as Hex),
    waitForTx: async () => "success" as const,
    isDone: async () => false,
  };
  const res = await decideRequest(db, admin, r.id, { decision: "approve", note: null }, ops, resolve);
  assert.equal(res.status, 200);
  assert.deepEqual(calls, { withdraw: 1, revoke: 0 });
  const [after] = await db.select().from(schema.listings).where(eq(schema.listings.id, l.id));
  assert.ok(after.withdrawnAt);
  assert.equal(after.active, false);
});
