// A signed-in validator's approval carries their wallet's signature over the exact decision (POST /api/verifications),
// kept on the decision and put into the token's metadata. Real route handlers on an in-memory Postgres (PGlite).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";
process.env.IPFS_API_URL = "http://127.0.0.1:1";
delete process.env.OPERATOR_PRIVATE_KEY;

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb, getDemoOrgId } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { signApproval } = await import("./sign-approval");
const { issueNonce } = await import("../src/lib/validator-auth");
const { buildTokenMetadata } = await import("@rb/pipeline");
const signInRoute = await import("../src/app/api/auth/sign-in/route");
const verificationsRoute = await import("../src/app/api/verifications/route");
const metadataRoute = await import("../src/app/api/submissions/[id]/metadata/route");

const db = await getDb();
let ip = 0;

function req(url: string, o: { method?: string; cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.9.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}

beforeEach(async () => {
  for (const t of ["action_log", "verifications", "validator_sessions", "auth_nonces", "listings", "impact_submissions", "users"]) {
    await db.execute(sql.raw(`delete from ${t}`));
  }
});

async function validator(name = "Vera") {
  const account = privateKeyToAccount(generatePrivateKey());
  const [u] = await db.insert(schema.users).values({ walletAddress: account.address.toLowerCase(), displayName: name, role: "validator" }).returning();
  const now = new Date();
  const message = createSiweMessage({ address: account.address, chainId: 421614, domain: HOST, nonce: await issueNonce(), uri: ORIGIN, version: "1", statement: "Sign in to Regen Bazaar as validator", issuedAt: now, expirationTime: new Date(now.getTime() + 300_000) });
  const res = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: { message, signature: await account.signMessage({ message }) } }));
  assert.equal(res.status, 200);
  return { id: u.id, account, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}

async function impact(o: Partial<typeof schema.impactSubmissions.$inferInsert> = {}) {
  const [s] = await db
    .insert(schema.impactSubmissions)
    .values({ orgId: await getDemoOrgId(db), title: "Beach cleanup", description: "x", status: "pending_verification", ivValue: "100", ...o })
    .returning();
  return s;
}

const decide = (cookie: string, body: Record<string, unknown>) => verificationsRoute.POST(req("/api/verifications", { method: "POST", cookie, body }));
const statusOf = async (id: string) => (await db.select().from(schema.impactSubmissions).where(eq(schema.impactSubmissions.id, id)))[0].status;

test("an approval without the validator's signature is refused and changes nothing", async () => {
  const v = await validator();
  const s = await impact();
  const res = await decide(v.cookie, { submissionId: s.id, decision: "approve" });
  assert.equal(res.status, 401);
  assert.match(((await res.json()) as { error: string }).error, /sign the approval/);
  assert.equal(await statusOf(s.id), "pending_verification");
  assert.equal((await db.select().from(schema.verifications)).length, 0);
});

test("a signed approval is kept on the decision, names the creator's signature, and goes into the token metadata", async () => {
  const v = await validator();
  const creatorSig = "0x" + "ab".repeat(65);
  const s = await impact({ submittedBy: "0x" + "7".repeat(40), submitMessage: "signed report", submitSignature: creatorSig });
  const approval = await signApproval(v.account, s);
  const res = await decide(v.cookie, { submissionId: s.id, decision: "approve", approval });
  assert.equal(res.status, 200);
  assert.equal(await statusOf(s.id), "verified");
  const [row] = await db.select().from(schema.verifications).where(eq(schema.verifications.submissionId, s.id));
  assert.equal(row.signedBy, v.account.address.toLowerCase());
  assert.equal(row.signature, approval.signature);
  assert.equal(row.signMessage, approval.message);
  const decided = JSON.parse(row.signedDecision ?? "{}") as Record<string, unknown>;
  assert.deepEqual([decided.decision, decided.submissionId, decided.creatorSignature], ["approve", s.id, creatorSig]);

  const meta = (await (await metadataRoute.GET(req(`/api/submissions/${s.id}/metadata`), { params: Promise.resolve({ id: s.id }) })).json()) as {
    properties: { validatorSignature?: { wallet: string; decision: string; signature: string; scheme: string } };
  };
  assert.equal(meta.properties.validatorSignature?.wallet, v.account.address.toLowerCase());
  assert.equal(meta.properties.validatorSignature?.signature, approval.signature);
  assert.equal(meta.properties.validatorSignature?.decision, row.signedDecision);
  assert.equal(meta.properties.validatorSignature?.scheme, "eip-4361 personal_sign");
});

test("the signature must name exactly the level, ESM and partner sent", async () => {
  const v = await validator();
  const s = await impact({ methodologyVersion: "v0.2", extractedActions: [], context: {} });
  const signedP1 = await signApproval(v.account, s, { proofLevel: "P1" });
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "approve", proofLevel: "P2", approval: signedP1 })).status, 401, "signed P1, sent P2");
  const signedEsm = await signApproval(v.account, s, { proofLevel: "P1", esm: 1.1 });
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "approve", proofLevel: "P1", esm: 1.2, approval: signedEsm })).status, 401, "signed ESM 1.1, sent 1.2");
  const forged = await signApproval(v.account, s, { proofLevel: "P1", decision: JSON.stringify({ v: 1, decision: "approve", submissionId: s.id }) });
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "approve", proofLevel: "P1", approval: forged })).status, 401, "a decision text of its own");
  const [after] = await db.select().from(schema.impactSubmissions).where(eq(schema.impactSubmissions.id, s.id));
  assert.equal(after.proofLevel, null, "nothing applied before the signature is checked");
  const good = await signApproval(v.account, s, { proofLevel: "P1", esm: 1.1 });
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "approve", proofLevel: "P1", esm: 1.1, approval: good })).status, 200);
});

test("only the signed-in validator's own wallet, this site's network and a fresh nonce count", async () => {
  const v = await validator();
  const other = await validator("Otto");
  const s = await impact();
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "approve", approval: await signApproval(other.account, s) })).status, 401, "another validator's wallet");
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "approve", approval: await signApproval(v.account, s, { chainId: 1 }) })).status, 401, "another network");
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "approve", approval: await signApproval(v.account, s, { statement: "Sign in to Regen Bazaar as validator" }) })).status, 401, "a sign-in message");
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "approve", approval: await signApproval(v.account, s, { nonce: "f".repeat(32) }) })).status, 401, "a nonce the site never gave");

  const nonce = await issueNonce();
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "approve", approval: await signApproval(v.account, s, { nonce }) })).status, 200);
  const t = await impact({ title: "Second" });
  assert.equal((await decide(v.cookie, { submissionId: t.id, decision: "approve", approval: await signApproval(v.account, t, { nonce }) })).status, 401, "a used nonce");
  assert.equal(await statusOf(t.id), "pending_verification");
});

test("reject and request for more proof need no wallet signature", async () => {
  const v = await validator();
  const s = await impact();
  assert.equal((await decide(v.cookie, { submissionId: s.id, decision: "request_info", note: "Please add a dated photo" })).status, 200);
  const [row] = await db.select().from(schema.verifications).where(eq(schema.verifications.submissionId, s.id));
  assert.equal(row.signature, null);
});

test("token metadata carries the validator's signature only when there is one", () => {
  const base = { title: "x", actions: [], impactValue: 1, editions: 1, tablesVersion: "t" };
  assert.equal(buildTokenMetadata(base).properties.validatorSignature, undefined);
  const withSig = buildTokenMetadata({ ...base, validatorSignature: { wallet: "0xabc", decision: "{}", message: "m", signature: "0x1" } });
  assert.deepEqual(withSig.properties.validatorSignature, { wallet: "0xabc", decision: "{}", message: "m", signature: "0x1", scheme: "eip-4361 personal_sign" });
});
