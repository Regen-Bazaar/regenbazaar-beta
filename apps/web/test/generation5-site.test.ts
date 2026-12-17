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
const { recordOrReuse, unlistedAttestation, replacedOnEveryNode, recordableAgain } = await import("../src/lib/generation5-register");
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
  await db.execute(sql`delete from attestation_claims`);
});

async function submission() {
  const [s] = await db.insert(schema.impactSubmissions).values({ orgId: await getDemoOrgId(db), title: "G5", description: "x", status: "pending_verification", ivValue: "100" }).returning();
  return s.id;
}

let counter = 0;
const uidOf = (n: number) => ("0x" + n.toString(16).padStart(2, "0").repeat(32)) as Hex;
type Terms = { minPriceUsd: bigint; partnerFeeBps: number; maxEditions: number };
function chain(o: { withdrawn?: boolean; creator?: Hex; minPriceUsd?: bigint; slow?: boolean; dropBroadcast?: boolean; reverted?: boolean } = {}) {
  const calls = { attest: 0, broadcast: 0, saleTerms: 0 };
  const made: { uid: Hex; terms: Terms }[] = [];
  const sent = new Map<Hex, Hex>(); // tx hash -> uid, for transactions that reached the chain
  const signed = new Map<Hex, Hex>();
  return {
    calls,
    made,
    sent,
    ops: {
      sign: async (_n: unknown, _ngo: Hex, _iv: string, _uri: string, extra: { terms: Terms }) => {
        calls.attest++;
        if (o.slow) await new Promise((r) => setTimeout(r, 20));
        counter++;
        const uid = uidOf(counter + 16);
        const txHash = uidOf(counter + 99);
        made.push({ uid, terms: extra.terms });
        signed.set(txHash, uid);
        return { txHash, rawTx: ("0x" + txHash.slice(2) + "aa") as Hex };
      },
      broadcast: async (_n: unknown, rawTx: Hex) => {
        calls.broadcast++;
        const txHash = ("0x" + rawTx.slice(2, 66)) as Hex;
        if (!o.dropBroadcast && signed.has(txHash)) sent.set(txHash, signed.get(txHash)!);
      },
      receipt: async (_n: unknown, txHash: Hex) => {
        if (o.reverted && signed.has(txHash)) return { state: "reverted" as const };
        const uid = sent.get(txHash);
        return uid ? { state: "mined" as const, uid, attestedAt: 1_800_000_000 } : { state: "unknown" as const };
      },
      // the slot really is used by another transaction on every node, unless a test says otherwise
      replaced: async () => true,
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

test("a reused record refuses an approval whose proof level, Impact Value or payout wallet changed", async () => {
  const id = await submission();
  const c = chain();
  await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never);
  const now = input(10_000_000n);
  for (const changed of [{ ...now, claim: { ...now.claim, proofLevel: 1 } }, { ...now, ivDecimal: "40" }, { ...now, creator: "0x2222222222222222222222222222222222222222" as Hex }]) {
    await assert.rejects(() => recordOrReuse(db, net, id, changed, c.ops as never), /changed since it was recorded/);
  }
  assert.equal((await recordOrReuse(db, net, id, { ...now, ivDecimal: "100.0" }, c.ops as never)).reused, true, "the same value written differently is no change");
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

test("an impact with no Impact Value is never recorded: nothing is signed", async () => {
  const id = await submission();
  const c = chain();
  await assert.rejects(() => recordOrReuse(db, net, id, { ...input(10_000_000n), ivDecimal: "0.0000" }, c.ops as never), /Impact Value of zero/);
  assert.equal((await claimRows(id)).length, 0);
  assert.equal(await unlistedAttestation(db, CHAIN_ID, id), null);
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
  assert.match(explainSaleError('reverted with the following signature: "0x1fe7da08"'), /same wallet/, "only the code of PayerNotAllowed()");
  assert.equal(explainSaleError("user rejected the request"), "user rejected the request");
  assert.equal(explainSaleError("chain mismatch"), "chain mismatch");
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

// ---- one attestation per impact: the claim, and a crash at each step ----
const CHAIN_ID = net.chain.id;
const claimRows = (id: string) => db.select().from(schema.attestationClaims).where(eq(schema.attestationClaims.submissionId, id));
const storedFor = { metadataURI: "ipfs://first", creator: CREATOR, impactValue: "100", proofLevel: 2, methodologyVersion: "v0.2", validator: zeroAddress as Hex, partner: PARTNER, transferable: true, terms: { maxEditions: 100, minPriceUsd: "5000000", partnerFeeBps: 500, royaltyBps: 250, resaleFeeBps: 250, resalePartnerBps: 250 } };

test("two approvals at the same moment attest once", async () => {
  const id = await submission();
  const c = chain({ slow: true });
  const out = await Promise.allSettled([recordOrReuse(db, net, id, input(10_000_000n), c.ops as never), recordOrReuse(db, net, id, input(10_000_000n), c.ops as never)]);
  assert.equal(c.calls.attest, 1, "exactly one attestation was made");
  const ok = out.filter((o) => o.status === "fulfilled");
  assert.ok(ok.length >= 1, "one approval went through");
  for (const o of out) if (o.status === "rejected") assert.match(String(o.reason), /being recorded by another approval/);
  assert.equal((await db.select().from(schema.impactAttestations).where(eq(schema.impactAttestations.submissionId, id))).length, 1);
  assert.equal((await claimRows(id)).filter((r) => r.status === "intent" || r.status === "sent").length, 0, "no claim stays open");
});

test("a claim that crashed before signing blocks others only until its lease ends", async () => {
  const id = await submission();
  const c = chain();
  const lease = (ms: number) => new Date(Date.now() + ms);
  await db.insert(schema.attestationClaims).values({ submissionId: id, chainId: CHAIN_ID, status: "intent", terms: storedFor, leaseUntil: lease(60_000) });
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), c.ops as never), /being recorded by another approval/);
  assert.equal(c.calls.attest, 0);
  await db.update(schema.attestationClaims).set({ leaseUntil: lease(-1000) }).where(eq(schema.attestationClaims.submissionId, id));
  const rec = await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never);
  assert.equal(rec.reused, false);
  assert.equal(c.calls.attest, 1);
  const rows = await claimRows(id);
  assert.deepEqual(rows.map((r) => r.status).sort(), ["done", "failed"]);
});

test("a crash after the transaction was saved, before its row: the retry finds it and attests nothing", async () => {
  const id = await submission();
  const c = chain();
  const txHash = uidOf(200);
  c.sent.set(txHash, uidOf(201)); // it reached the chain
  c.made.push({ uid: uidOf(201), terms: { minPriceUsd: 5_000_000n, partnerFeeBps: 500, maxEditions: 100 } });
  await db.insert(schema.attestationClaims).values({ submissionId: id, chainId: CHAIN_ID, status: "sent", txHash, rawTx: "0x" + txHash.slice(2) + "aa", terms: storedFor, leaseUntil: new Date() });
  const rec = await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never);
  assert.equal(rec.reused, true);
  assert.equal(rec.uid, uidOf(201));
  assert.equal(c.calls.attest, 0, "no second attestation");
  const rows = await db.select().from(schema.impactAttestations).where(eq(schema.impactAttestations.submissionId, id));
  assert.equal(rows.length, 1);
  assert.equal((await claimRows(id))[0].status, "done");
});

test("a saved transaction with no result is sent again and never replaced by a new attestation", async () => {
  const id = await submission();
  const c = chain({ dropBroadcast: true }); // the node never takes it
  const txHash = uidOf(210);
  await db.insert(schema.attestationClaims).values({ submissionId: id, chainId: CHAIN_ID, status: "sent", txHash, rawTx: "0x" + txHash.slice(2) + "aa", terms: storedFor, leaseUntil: new Date() });
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), c.ops as never), /result is not known yet/);
  assert.equal(c.calls.attest, 0);
  assert.equal(c.calls.broadcast, 1, "the same bytes were offered again");
  assert.equal((await claimRows(id))[0].status, "sent", "still blocks a new attestation");
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), c.ops as never), /result is not known yet/);
  assert.equal(c.calls.attest, 0);
});

test("a transaction that failed on the chain frees the impact for a new try", async () => {
  const id = await submission();
  const bad = chain({ reverted: true });
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), bad.ops as never), /failed on the chain/);
  assert.equal((await claimRows(id))[0].status, "failed");
  const good = chain();
  const rec = await recordOrReuse(db, net, id, input(10_000_000n), good.ops as never);
  assert.equal(rec.reused, false);
  assert.equal(good.calls.attest, 1);
});

test("a send that cannot reach the node keeps the claim, and the retry sends the same bytes", async () => {
  const id = await submission();
  const c = chain();
  const failing = { ...c.ops, broadcast: async () => { throw new Error("node down"); } };
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), failing as never), /node down/);
  assert.equal((await claimRows(id))[0].status, "sent");
  assert.equal(c.calls.attest, 1);
  const rec = await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never); // the node is back: same bytes, same record
  assert.equal(c.calls.attest, 1, "still one attestation");
  assert.equal(rec.reused, true);
});

test("a signing error frees the claim at once", async () => {
  const id = await submission();
  const c = chain();
  const failing = { ...c.ops, sign: async () => { throw new Error("no key"); } };
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), failing as never), /no key/);
  assert.equal((await claimRows(id))[0].status, "failed");
  assert.equal((await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never)).reused, false);
});

test("a node that says the slot is already used closes the claim; a plain failure keeps it", async () => {
  const id = await submission();
  const c = chain();
  const taken = { ...c.ops, broadcast: async () => { throw new Error("nonce too low: next nonce 7, tx nonce 6"); } };
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), taken as never), /took the place of this record/);
  assert.equal((await claimRows(id))[0].status, "failed");
  const rec = await recordOrReuse(db, net, id, input(10_000_000n), c.ops as never);
  assert.equal(rec.reused, false);
  assert.equal(c.calls.attest, 2, "the refused one was dropped, a new one signed");
});

test("a record made by another approval after the first look stops this one before signing", async () => {
  const id = await submission();
  const c = chain();
  // Listed already, and newer than this call's start: the other approval finished while this one was between its first look and its claim.
  const future = new Date(Date.now() + 60_000);
  await db.insert(schema.impactAttestations).values({ submissionId: id, chainId: CHAIN_ID, easUid: uidOf(240), txHash: uidOf(241), attestedAt: future, terms: storedFor, createdAt: future });
  await db.insert(schema.listings).values({ submissionId: id, chainId: CHAIN_ID, tokenId: tokenIdFromUid(uidOf(240)), totalIvWei: "1", maxEditions: 100, pricePerEdition: "10000000", currency: zeroAddress, beneficiary: CREATOR, easUid: uidOf(240), metadataUri: "ipfs://x", contractGeneration: 5 });
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), c.ops as never), /recorded by another approval just now/);
  assert.equal(c.calls.attest, 0, "nothing new signed");
  assert.equal((await claimRows(id)).filter((r) => r.status === "intent" || r.status === "sent").length, 0, "the claim is released");
});

test("a lagging second node: 'nonce too low' keeps the claim, and the record found later is the only one", async () => {
  const id = await submission();
  const c = chain();
  let mined: Hex | null = null;
  let lagging = true; // the second node has no receipt yet
  const nonceOf = 6;
  const nodes = [
    { finalizedNonce: async () => nonceOf + 1, hasReceipt: async () => false },
    { finalizedNonce: async () => (lagging ? nonceOf : nonceOf + 1), hasReceipt: async () => !lagging },
  ];
  const ops = {
    ...c.ops,
    broadcast: async (n: unknown, rawTx: Hex) => {
      await c.ops.broadcast(n, rawTx); // our transaction did reach the chain
      mined = ("0x" + rawTx.slice(2, 66)) as Hex;
      throw new Error("nonce too low: next nonce 7, tx nonce 6");
    },
    receipt: async (n: unknown, txHash: Hex) => (lagging ? { state: "unknown" as const } : c.ops.receipt(n, txHash)),
    replaced: async () => replacedOnEveryNode(nodes, mined!, CREATOR, nonceOf),
  };
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), ops as never), /result is not known yet/);
  assert.equal((await claimRows(id))[0].status, "sent");
  lagging = false;
  const rec = await recordOrReuse(db, net, id, input(10_000_000n), ops as never);
  assert.equal(rec.reused, true);
  assert.equal(c.calls.attest, 1, "exactly one attestation");
});

test("a slot counts as taken only when every node shows it finalized and none has the receipt", async () => {
  const node = (nonce: number, has: boolean | "down") => ({
    finalizedNonce: async () => nonce,
    hasReceipt: async () => {
      if (has === "down") throw new Error("node down");
      return has;
    },
  });
  const ask = (...nodes: ReturnType<typeof node>[]) => replacedOnEveryNode(nodes, uidOf(1), CREATOR, 6);
  assert.equal(await ask(node(7, false), node(7, false)), true);
  assert.equal(await ask(node(7, false), node(6, false)), false, "not finalized on one node");
  assert.equal(await ask(node(7, false), node(7, true)), false, "our transaction is mined");
  assert.equal(await ask(node(7, false), node(7, "down")), false, "one node cannot answer");
  assert.equal(await ask(), false);
});

test("only an impact whose newest listing is a withdrawn generation 5 one may be approved again", async () => {
  const id = await submission();
  assert.equal(await recordableAgain(db, id), false, "never listed");
  const row = { submissionId: id, chainId: net.chain.id, totalIvWei: "1", maxEditions: 100, pricePerEdition: "1", currency: zeroAddress, beneficiary: CREATOR, metadataUri: "ipfs://x", contractGeneration: 5 };
  const [first] = await db.insert(schema.listings).values({ ...row, tokenId: tokenIdFromUid(uidOf(50)), easUid: uidOf(50), createdAt: new Date(Date.now() - 60_000) }).returning();
  assert.equal(await recordableAgain(db, id), false, "on sale");
  await db.update(schema.listings).set({ withdrawnAt: new Date() }).where(eq(schema.listings.id, first.id));
  assert.equal(await recordableAgain(db, id), true);
  await db.insert(schema.listings).values({ ...row, tokenId: tokenIdFromUid(uidOf(51)), easUid: uidOf(51) });
  assert.equal(await recordableAgain(db, id), false, "already recorded again");
});

test("an approval that read the old withdrawn listing stops when a new one appeared meanwhile", async () => {
  const id = await submission();
  const c = chain();
  const hourAgo = new Date(Date.now() - 3_600_000);
  await db.insert(schema.impactAttestations).values({ submissionId: id, chainId: CHAIN_ID, easUid: uidOf(60), txHash: uidOf(61), attestedAt: hourAgo, terms: storedFor, createdAt: hourAgo });
  await db.insert(schema.listings).values({ submissionId: id, chainId: CHAIN_ID, tokenId: tokenIdFromUid(uidOf(60)), totalIvWei: "1", maxEditions: 100, pricePerEdition: "10000000", currency: zeroAddress, beneficiary: CREATOR, easUid: uidOf(60), metadataUri: "ipfs://x", contractGeneration: 5 });
  await assert.rejects(() => recordOrReuse(db, net, id, input(10_000_000n), c.ops as never), /recorded by another approval just now/);
  assert.equal(c.calls.attest, 0);
});
