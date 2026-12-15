// One DeCleanup cleanup sold through the normal submission: the real approval route on in-memory Postgres (PGlite).
// A local stand-in plays three chains (the recorded DeCleanup answers for Celo and Base mainnet, and a Celo Sepolia
// that accepts the attestation) and the IPFS node; the IPFS gateways are replayed. No network.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";
import { keccak256, stringToBytes } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { EOA_SUBMITTER, SAFE, SAFE_OWNER, recordedAnswer, replayFetch } from "./decleanup-fixtures";

const WORD = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const pinned: string[] = [];
let attests = 0;
let attestFails = false;

function saleChain(method: string): unknown {
  const block = { number: "0x2", hash: WORD(2), parentHash: WORD(1), timestamp: "0x1", baseFeePerGas: "0x1", gasLimit: "0x1c9c380", gasUsed: "0x0", transactions: [] };
  const answers: Record<string, unknown> = {
    eth_chainId: "0xaa044c",
    eth_blockNumber: "0x2",
    eth_getBlockByNumber: block,
    eth_gasPrice: "0x1",
    eth_maxPriorityFeePerGas: "0x1",
    eth_estimateGas: "0x30000",
    eth_getTransactionCount: "0x0",
  };
  if (method === "eth_sendRawTransaction") {
    if (attestFails) throw new Error("the sale network refused the transaction");
    return WORD(++attests);
  }
  if (method === "eth_getTransactionReceipt") {
    const hash = WORD(attests);
    const where = { blockHash: WORD(2), blockNumber: "0x2", transactionHash: hash, transactionIndex: "0x0" };
    const topics = [keccak256(stringToBytes("Attested(address,address,bytes32,bytes32)")), WORD(1), WORD(2), WORD(3)];
    return { ...where, from: "0x" + "1".repeat(40), to: "0x" + "2".repeat(40), cumulativeGasUsed: "0x1", gasUsed: "0x1", effectiveGasPrice: "0x1", contractAddress: null, status: "0x1", type: "0x2", logsBloom: "0x" + "0".repeat(512), logs: [{ ...where, address: "0x" + "2".repeat(40), topics, data: WORD(1000 + attests), logIndex: "0x0", removed: false }] };
  }
  return answers[method];
}

const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c: Buffer) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    const json = (data: unknown) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.url?.startsWith("/api/v0/add")) {
      pinned.push(body);
      return json({ Hash: `bafkreitest${pinned.length}` });
    }
    const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: unknown[] };
    const reply = (x: Record<string, unknown>) => json({ jsonrpc: "2.0", id, ...x });
    if (req.url === "/sale") {
      try {
        const result = saleChain(method);
        return result === undefined ? reply({ error: { code: -32601, message: "no such method" } }) : reply({ result });
      } catch (e) {
        return reply({ error: { code: -32000, message: (e as Error).message } });
      }
    }
    const hit = recordedAnswer(req.url === "/base" ? 8453 : 42220, method, params ?? []);
    reply(hit ? (hit.error ? { error: hit.error } : { result: hit.result }) : { error: { code: -32601, message: "not recorded" } });
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
after(() => server.close());
const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const realFetch = globalThis.fetch;
globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) =>
  /^https:\/\/(gateway\.pinata\.cloud|ipfs\.io|dweb\.link)\//.test(String(url)) ? replayFetch(url as string) : realFetch(url, init)) as typeof fetch;

process.env.PGLITE_DIR = "memory://";
delete process.env.VALIDATOR_AUTH; // shared access code: no wallet signatures needed for a decision
process.env.ADMIN_TOKEN = "shared-code-for-tests-0123456789";
process.env.IPFS_API_URL = local;
process.env.DECLEANUP_RPC_URL = `${local}/celo`;
process.env.DECLEANUP_BASE_RPC_URL = `${local}/base`;
process.env.RPC_URL_11142220 = `${local}/sale`;
process.env.OPERATOR_PRIVATE_KEY = generatePrivateKey();
process.env.VOUCHER_SIGNER_PRIVATE_KEY = generatePrivateKey();
process.env.ATTESTER_PRIVATE_KEY = generatePrivateKey();

const ORIGIN = "https://app.regenbazaar.com";
const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const verificationsRoute = await import("../src/app/api/verifications/route");
const cleanupRoute = await import("../src/app/api/review/[id]/cleanup/route");
const metadataRoute = await import("../src/app/api/submissions/[id]/metadata/route");
const { fileRequest, decideRequest } = await import("../src/lib/withdrawals");
const db = await getDb();

const CELO_SEPOLIA = 11142220;
const EOA_11 = "0x303265ac916ccd8844e2bd2a61c6522b19f19ecb"; // submitter of Celo #11 and Base #2
const STRANGER = "0x" + "9".repeat(40);
let ip = 0;

function req(url: string, method = "GET", body?: unknown, signedIn = true) {
  ip += 1;
  const headers: Record<string, string> = { "x-real-ip": `10.7.${Math.floor(ip / 250)}.${ip % 250}` };
  if (signedIn) headers["x-admin-token"] = process.env.ADMIN_TOKEN!;
  if (body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

const [decleanup] = await db.insert(schema.partners).values({ name: "DeCleanup", payoutAddress: "0x" + "d".repeat(40), feeBps: 250 }).returning();
const [someoneElse] = await db.insert(schema.partners).values({ name: "Another partner", payoutAddress: "0x" + "e".repeat(40), feeBps: 250 }).returning();

async function impact(creator: string, o: Partial<typeof schema.impactSubmissions.$inferInsert> = {}) {
  let [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.walletAddress, creator));
  org ??= (await db.insert(schema.organizations).values({ walletAddress: creator, name: "Cleaner", slug: `c-${creator.slice(2, 10)}` }).returning())[0];
  const [s] = await db
    .insert(schema.impactSubmissions)
    .values({ orgId: org.id, title: "Park cleanup", description: "x", status: "pending_verification", ivValue: "100", chainId: CELO_SEPOLIA, submittedBy: creator, claimedPartnerId: decleanup.id, ...o })
    .returning();
  return s.id;
}
const approve = (submissionId: string, cleanup?: unknown, partnerId: string | null = decleanup.id) =>
  verificationsRoute.POST(req("/api/verifications", "POST", { submissionId, decision: "approve", partnerId, ...(cleanup ? { cleanup } : {}) }));
const celo = (id: string) => ({ source: "celo-submission-v1", id });
const base = (id: string) => ({ source: "base-cleanup-v1", id });
const registry = () => db.select().from(schema.externalCleanups);
const listingsOf = (id: string) => db.select().from(schema.listings).where(eq(schema.listings.submissionId, id));
const statusOf = async (id: string) => (await db.select().from(schema.impactSubmissions).where(eq(schema.impactSubmissions.id, id)))[0].status;
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

async function refused(id: string, res: Response, status: number, message: RegExp) {
  assert.equal(res.status, status);
  assert.match(await errorOf(res), message);
  assert.equal(await statusOf(id), "pending_verification");
  assert.equal((await listingsOf(id)).length, 0);
  assert.equal((await db.select().from(schema.verifications).where(eq(schema.verifications.submissionId, id))).length, 0);
}

beforeEach(async () => {
  attestFails = false;
  for (const t of ["external_cleanup_photos", "external_cleanups", "withdrawal_requests", "action_log", "verifications", "listings", "partner_confirmations", "impact_submissions"]) {
    await db.execute(sql.raw(`delete from ${t}`));
  }
});

test("the owner of the Safe that submitted Celo #10: listed and registered together", async () => {
  const id = await impact(SAFE_OWNER);
  const res = await approve(id, celo("10"));
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const [row] = await registry();
  assert.deepEqual(
    [row.source, row.chainId, row.submissionId, row.state, row.impactId, row.submitter, row.ownerWallet],
    ["celo-submission-v1", 42220, "10", "listed", id, SAFE, SAFE_OWNER],
  );
  assert.equal((row.snapshot as { reportedWeightKg: number }).reportedWeightKg, 33.73);
  const [listing] = await listingsOf(id);
  assert.equal(listing.partnerId, decleanup.id);
  assert.equal(listing.beneficiary, SAFE_OWNER);
  const meta = pinned.at(-1)!;
  assert.match(meta, /"source":\{"platform":"DeCleanup","chainId":42220/);
  assert.match(meta, /"submissionIds":\["10"\]/);
  assert.doesNotMatch(meta, /"lat"|"lon"|latitude/);
  // the public preview of the metadata shows the same block
  const preview = await (await metadataRoute.GET(req(`/api/submissions/${id}/metadata`, "GET"), { params: Promise.resolve({ id }) })).text();
  assert.match(preview, /"source":\{"platform":"DeCleanup","chainId":42220/);
  assert.match(preview, /"submissionIds":\["10"\]/);
});

test("the wallet that submitted the cleanup itself is accepted", async () => {
  assert.equal((await approve(await impact(EOA_SUBMITTER), celo("0"))).status, 200);
  assert.equal((await registry())[0].ownerWallet, EOA_SUBMITTER);
});

test("a rejected or missing cleanup is refused at approval and nothing changes", async () => {
  const id = await impact(SAFE_OWNER);
  await refused(id, await approve(id, celo("5")), 422, /not approved Celo #5: it is rejected/);
  await refused(id, await approve(id, celo("999")), 422, /no cleanup #999/);
  assert.equal((await registry()).length, 0);
});

test("a wallet that is neither the submitter nor a Safe owner is refused", async () => {
  const id = await impact(STRANGER);
  await refused(id, await approve(id, celo("10")), 422, /not the impact creator's wallet and not a Safe/);
  await refused(id, await approve(id, celo("0")), 422, /not the impact creator's wallet and not a Safe/);
  assert.equal((await registry()).length, 0);
});

test("a chain that does not answer refuses with 503, not as a failed listing", async () => {
  const id = await impact(SAFE_OWNER);
  await refused(id, await approve(id, celo("7")), 503, /could not read DeCleanup/); // #7 was never recorded
});

test("a cleanup needs the DeCleanup partner, a Celo impact, a signed report and a sound number", async () => {
  const id = await impact(SAFE_OWNER);
  await refused(id, await approve(id, celo("10"), null), 422, /partner DeCleanup/);
  await refused(id, await approve(id, celo("10"), someoneElse.id), 422, /did not name Another partner/);
  await refused(id, await approve(id, { source: "celo-submission-v1", id: "10; drop" }), 422, /chain and a cleanup number/);
  const elsewhere = await impact(SAFE_OWNER, { chainId: 421614 });
  await refused(elsewhere, await approve(elsewhere, celo("10")), 422, /sold on Celo only/);
  const unsigned = await impact(SAFE_OWNER, { submittedBy: null });
  await refused(unsigned, await approve(unsigned, celo("10")), 422, /not signed by the payout wallet/);
  assert.equal((await registry()).length, 0);
});

test("the same cleanup cannot be sold twice", async () => {
  assert.equal((await approve(await impact(SAFE_OWNER), celo("10"))).status, 200);
  const second = await impact(SAFE_OWNER);
  await refused(second, await approve(second, celo("10")), 409, /already registered/);
  assert.equal((await registry()).length, 1);
});

test("Base #2 is refused when Celo #11 is registered: the same photos", async () => {
  assert.equal((await approve(await impact(EOA_11), celo("11"))).status, 200);
  const second = await impact(EOA_11);
  await refused(second, await approve(second, base("2")), 409, /already registered with celo-submission-v1 #11/);
  const rows = await registry();
  assert.deepEqual(rows.map((r) => r.state).sort(), ["duplicate", "listed"]);
});

test("a listing that fails leaves no registry row: the sale network refuses", async () => {
  attestFails = true;
  const id = await impact(SAFE_OWNER);
  assert.equal((await approve(id, celo("10"))).status, 502);
  assert.equal((await registry()).length, 0);
  assert.equal((await listingsOf(id)).length, 0);
  assert.equal((await db.select().from(schema.partnerConfirmations)).length, 0, "nothing reads as confirmed for a listing that failed");
  attestFails = false;
  assert.equal((await approve(id, celo("10"))).status, 200);
});

test("a listing that fails leaves no registry row: the database refuses the listing itself", async () => {
  await db.execute(sql.raw(`create function refuse_listing() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$`));
  await db.execute(sql.raw(`create trigger refuse_listing before insert on listings for each row execute function refuse_listing()`));
  try {
    const id = await impact(SAFE_OWNER);
    assert.equal((await approve(id, celo("10"))).status, 502);
    assert.equal((await registry()).length, 0);
    assert.equal((await db.select().from(schema.externalCleanupPhotos)).length, 0);
    assert.equal(await statusOf(id), "pending_verification");
  } finally {
    await db.execute(sql.raw(`drop trigger refuse_listing on listings`));
    await db.execute(sql.raw(`drop function refuse_listing()`));
  }
});

test("withdrawing the impact does not free its cleanup", async () => {
  const id = await impact(SAFE_OWNER);
  assert.equal((await approve(id, celo("10"))).status, 200);
  const [listing] = await listingsOf(id);
  const validator = { userId: null, wallet: null, name: null, role: "validator" as const, via: "shared" as const };
  const filed = await fileRequest(db, validator, { listingId: listing.id, reason: "the photos were taken from someone else" });
  assert.equal(filed.status, 201);
  const chain = { sendWithdraw: async () => null, sendRevoke: async () => null, waitForTx: async () => "success" as const, isDone: async () => false };
  const decided = await decideRequest(db, { ...validator, role: "admin" }, (filed.body.request as { id: string }).id, { decision: "approve", note: "confirmed" }, chain);
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  assert.equal((await registry())[0].state, "withdrawn");
  const second = await impact(SAFE_OWNER);
  await refused(second, await approve(second, celo("10")), 409, /already registered/);
});

test("without a cleanup number DeCleanup is not attached; an approval without a partner works as before", async () => {
  const plain = await impact(STRANGER, { chainId: CELO_SEPOLIA, submittedBy: null });
  assert.equal((await approve(plain, undefined, null)).status, 200);
  const partnered = await impact(STRANGER);
  await refused(partnered, await approve(partnered), 422, /type the DeCleanup cleanup number/);
  assert.equal((await approve(partnered, undefined, null)).status, 200);
  assert.equal(await statusOf(partnered), "tokenized");
  assert.equal((await listingsOf(partnered))[0].partnerId, null);
  assert.equal((await registry()).length, 0);
  assert.doesNotMatch(pinned.at(-1)!, /"source":/);
});

test("the validator's check shows the flags, never the place, and writes nothing", async () => {
  const id = await impact(EOA_SUBMITTER);
  const check = (cleanup: string, signedIn = true) =>
    cleanupRoute.GET(req(`/api/review/${id}/cleanup?source=celo-submission-v1&id=${cleanup}`, "GET", undefined, signedIn), { params: Promise.resolve({ id }) });
  assert.equal((await check("0", false)).status, 401);
  const res = await check("0");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { accepted: boolean; flags: string[] } & Record<string, unknown>;
  assert.equal(body.accepted, true);
  assert.ok(body.flags.some((f) => /Celo #8 \(rejected\), Celo #9 \(rejected\)/.test(f)), body.flags.join(" | "));
  assert.equal("lat" in body || "lon" in body, false);
  const same = (await (await check("2")).json()) as { accepted: boolean; problem: string; flags: string[] };
  assert.equal(same.accepted, false); // another creator's cleanup
  assert.ok(same.flags.includes("The before and after photos are the same file."));
  assert.ok(same.flags.some((f) => /No impact form/.test(f)));
  assert.equal((await registry()).length, 0);
});

// A partner without a record of its own: the creator's claim and a member's "this is ours" attach it (step 6).
test("claimed and confirmed by a member: listed with the partner, one approval line in the log", async () => {
  const id = await impact(STRANGER, { claimedPartnerId: someoneElse.id, submitSignature: "0xsent" });
  await db.insert(schema.partnerConfirmations).values({ submissionId: id, partnerId: someoneElse.id, kind: "member", answer: "ours", reportSignature: "0xsent" });
  const res = await approve(id, undefined, someoneElse.id);
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal((await listingsOf(id))[0].partnerId, someoneElse.id);
  const lines = (await db.select().from(schema.actionLog).where(eq(schema.actionLog.objectId, id))).filter((l) => l.action === "approve");
  assert.equal(lines.length, 1);
  assert.equal((lines[0].after as { partnerId: string }).partnerId, someoneElse.id);
});

test("a cleanup that attaches DeCleanup is kept as its confirmation", async () => {
  const id = await impact(SAFE_OWNER);
  assert.equal((await approve(id, celo("10"))).status, 200);
  const [c] = await db.select().from(schema.partnerConfirmations).where(eq(schema.partnerConfirmations.submissionId, id));
  assert.deepEqual([c.kind, c.answer, c.partnerId, (c.sourceRef as { id: string }).id], ["machine", "ours", decleanup.id, "10"]);
});
