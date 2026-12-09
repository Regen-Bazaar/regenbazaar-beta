// A decision is made only on an impact that is waiting for review, and a malformed id in the URL is "not found",
// never a server error (roles walk 06.12, findings F-5, F-1, F-6). Real route handlers on in-memory Postgres (PGlite).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
delete process.env.VALIDATOR_AUTH; // shared access code: no wallet signatures needed for a decision
process.env.ADMIN_TOKEN = "shared-code-for-tests-0123456789";
process.env.IPFS_API_URL = "http://127.0.0.1:1";
delete process.env.OPERATOR_PRIVATE_KEY;

const ORIGIN = "https://app.regenbazaar.com";
const { getDb, getDemoOrgId } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const verificationsRoute = await import("../src/app/api/verifications/route");
const voucherRoute = await import("../src/app/api/listings/[id]/voucher/route");
const listingPartnerRoute = await import("../src/app/api/listings/[id]/partner/route");
const editionLimitRoute = await import("../src/app/api/listings/[id]/edition-limit/route");
const partnerRoute = await import("../src/app/api/partners/[id]/route");
const withdrawalRoute = await import("../src/app/api/withdrawals/[id]/route");
const validatorRoute = await import("../src/app/api/validators/[id]/route");
const metadataRoute = await import("../src/app/api/submissions/[id]/metadata/route");
const proofRoute = await import("../src/app/api/submissions/[id]/proof/route");
const photosRoute = await import("../src/app/api/submissions/[id]/photos/route");
const imageRoute = await import("../src/app/api/submissions/[id]/image/route");
const reviewRoute = await import("../src/app/api/review/[id]/route");

const db = await getDb();
let ip = 0;
const TOKEN = { "x-admin-token": process.env.ADMIN_TOKEN! };
function req(url: string, method = "GET", body?: unknown) {
  ip += 1;
  const headers: Record<string, string> = { ...TOKEN, "x-real-ip": `10.1.${Math.floor(ip / 250)}.${ip % 250}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function submission(status: (typeof schema.submissionStatus.enumValues)[number]) {
  const [s] = await db
    .insert(schema.impactSubmissions)
    .values({ orgId: await getDemoOrgId(db), title: "Test cleanup", description: "x", status, ivValue: "100" })
    .returning();
  return s.id;
}
const statusOf = async (id: string) => (await db.select().from(schema.impactSubmissions).where(eq(schema.impactSubmissions.id, id)))[0].status;
const decide = (submissionId: string, decision: string) =>
  verificationsRoute.POST(req("/api/verifications", "POST", { submissionId, decision, note: decision === "approve" ? undefined : "the proof does not show the work" }));
const decisions = async (id: string) => (await db.select().from(schema.verifications).where(eq(schema.verifications.submissionId, id))).length;

beforeEach(async () => {
  await db.delete(schema.verifications);
});

// ---- decisions only on an impact that waits for review ----------------------------------------------------------

test("a pending impact can be approved, rejected, or asked for more proof", async () => {
  const a = await submission("pending_verification");
  assert.equal((await decide(a, "request_info")).status, 200);
  assert.equal(await statusOf(a), "pending_verification"); // a request changes no status: it can still be decided afterwards
  assert.equal((await decide(a, "approve")).status, 200);
  assert.equal(await statusOf(a), "verified");
  const r = await submission("pending_verification");
  assert.equal((await decide(r, "reject")).status, 200);
  assert.equal(await statusOf(r), "rejected");
});

test("an impact sent again after a rejection or a request is pending again and can be decided", async () => {
  const id = await submission("rejected");
  assert.equal((await decide(id, "approve")).status, 409);
  await db.update(schema.impactSubmissions).set({ status: "pending_verification" }).where(eq(schema.impactSubmissions.id, id)); // what "Edit and send again" does
  assert.equal((await decide(id, "approve")).status, 200);
});

for (const status of ["rejected", "tokenized", "verified", "draft", "scored"] as const) {
  for (const decision of ["approve", "reject", "request_info"]) {
    test(`a ${status} impact refuses "${decision}" with 409 and nothing changes`, async () => {
      const id = await submission(status);
      const res = await decide(id, decision);
      assert.equal(res.status, 409);
      const body = (await res.json()) as { error: string; current: string };
      assert.equal(body.current, status);
      assert.match(body.error, /waiting for review/);
      assert.equal(await statusOf(id), status);
      assert.equal(await decisions(id), 0); // no decision row, no log line for a refused call
    });
  }
}

test("a second reject of a rejected impact is refused", async () => {
  const id = await submission("pending_verification");
  assert.equal((await decide(id, "reject")).status, 200);
  assert.equal((await decide(id, "reject")).status, 409);
  assert.equal(await decisions(id), 1);
});

test("a tokenized impact keeps its status and its listing when a reject is tried", async () => {
  const id = await submission("tokenized");
  const [l] = await db
    .insert(schema.listings)
    .values({
      submissionId: id, chainId: 421614, tokenId: "1", totalIvWei: "1", maxEditions: 100, pricePerEdition: "1",
      currency: "0x" + "0".repeat(40), beneficiary: "0x" + "3".repeat(40), easUid: "0x" + "4".repeat(64), metadataUri: "ipfs://x",
    })
    .returning();
  assert.equal((await decide(id, "reject")).status, 409);
  assert.equal(await statusOf(id), "tokenized");
  const [after] = await db.select().from(schema.listings).where(eq(schema.listings.id, l.id));
  assert.equal(after.active, true);
});

test("an unknown submission is still 404", async () => {
  assert.equal((await decide("00000000-0000-4000-8000-000000000000", "reject")).status, 404);
});

// ---- ids that are not uuids -------------------------------------------------------------------------------------

const BAD_IDS = ["not-a-uuid", "-".repeat(36), "0".repeat(36), "00000000-0000-4000-8000-00000000000g", "1' or '1'='1"];

test("a malformed id in the URL answers 404 on every id route, never 500", async () => {
  for (const id of BAD_IDS) {
    const enc = encodeURIComponent(id);
    const calls: [string, Promise<Response>][] = [
      ["voucher", voucherRoute.GET(req(`/api/listings/${enc}/voucher?amount=1`), params(id))],
      ["listing partner", listingPartnerRoute.DELETE(req(`/api/listings/${enc}/partner`, "DELETE"), params(id))],
      ["edition limit", editionLimitRoute.POST(req(`/api/listings/${enc}/edition-limit`, "POST", {}), params(id))],
      ["partner", partnerRoute.PATCH(req(`/api/partners/${enc}`, "PATCH", { move: "close" }), params(id))],
      ["withdrawal", withdrawalRoute.POST(req(`/api/withdrawals/${enc}`, "POST", { decision: "reject" }), params(id))],
      ["validator", validatorRoute.PATCH(req(`/api/validators/${enc}`, "PATCH", { remove: true }), params(id))],
      ["metadata", metadataRoute.GET(req(`/api/submissions/${enc}/metadata`), params(id))],
      ["proof", proofRoute.POST(req(`/api/submissions/${enc}/proof`, "POST", {}), params(id))],
      ["photos", photosRoute.GET(req(`/api/submissions/${enc}/photos`), params(id))],
      ["image", imageRoute.GET(req(`/api/submissions/${enc}/image`), params(id))],
      ["review", reviewRoute.GET(req(`/api/review/${enc}`), params(id))],
    ];
    for (const [name, call] of calls) assert.equal((await call).status, 404, `${name} with id "${id}"`);
  }
});

test("a well-formed unknown id is still 404", async () => {
  const id = "00000000-0000-4000-8000-000000000000";
  assert.equal((await partnerRoute.PATCH(req(`/api/partners/${id}`, "PATCH", { move: "close" }), params(id))).status, 404);
  assert.equal((await listingPartnerRoute.DELETE(req(`/api/listings/${id}/partner`, "DELETE"), params(id))).status, 404);
});
