// The two read-only routes the outside watcher calls. In-memory Postgres (PGlite).
import { test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";

delete process.env.DATABASE_URL;
process.env.PGLITE_DIR = "memory://";

const { getDb, getDemoOrgId } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const listingRoute = await import("../src/app/api/watch/listing/route");
const statusRoute = await import("../src/app/api/watch/status/route");

const db = await getDb();
let ip = 0;
const get = (path: string) => new Request(`https://app.regenbazaar.com${path}`, { headers: { "x-real-ip": `10.9.0.${++ip % 250}` } });
const UID = "0x" + "ab".repeat(32);

test("listing: unknown record is not listed and not made by the site", async () => {
  const r = await listingRoute.GET(get(`/api/watch/listing?chain=11142220&uid=${UID}`));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { listed: false, siteMade: false });
});

test("listing: bad parameters are refused", async () => {
  for (const q of ["chain=x&uid=" + UID, "chain=11142220&uid=0x12", "chain=11142220", `chain=0&uid=${UID}`]) {
    assert.equal((await listingRoute.GET(get(`/api/watch/listing?${q}`))).status, 422, q);
  }
});

test("listing: a record the site attested but did not list is siteMade, a listed one is listed", async () => {
  const orgId = await getDemoOrgId(db);
  const [sub] = await db.insert(schema.impactSubmissions).values({ orgId, title: "t", description: "d" }).returning();
  await db.insert(schema.impactAttestations).values({ submissionId: sub.id, chainId: 11142220, easUid: UID, txHash: "0x" + "cd".repeat(32), attestedAt: new Date(), terms: {} });
  assert.deepEqual(await (await listingRoute.GET(get(`/api/watch/listing?chain=11142220&uid=${UID.toUpperCase().replace("0X", "0x")}`))).json(), { listed: false, siteMade: true });
  await db.insert(schema.listings).values({
    submissionId: sub.id, chainId: 11142220, tokenId: "1", totalIvWei: "1", maxEditions: 1, pricePerEdition: "1", currency: "0x0000000000000000000000000000000000000000",
    beneficiary: "0x0000000000000000000000000000000000000001", easUid: UID, metadataUri: "ipfs://x", onSaleFrom: new Date("2027-01-16T03:00:00Z"),
  });
  const j = await (await listingRoute.GET(get(`/api/watch/listing?chain=11142220&uid=${UID}`))).json();
  assert.equal(j.listed, true);
  assert.equal(j.submissionId, sub.id);
  assert.equal(j.onSaleFrom, "2027-01-16T03:00:00.000Z");
  // the same uid on another chain is a different record
  assert.equal((await (await listingRoute.GET(get(`/api/watch/listing?chain=421614&uid=${UID}`))).json()).listed, false);
});

test("status: the age of the oldest cursor per chain, grows when the recorder stops", async () => {
  await db.execute(sql`delete from record_cursors`);
  assert.deepEqual(await (await statusRoute.GET(get("/api/watch/status"))).json(), { recorder: [] });
  await db.insert(schema.recordCursors).values([
    { chainId: 11142220, contract: "0x01", lastBlock: 5, updatedAt: new Date(Date.now() - 40 * 60_000) },
    { chainId: 11142220, contract: "0x02", lastBlock: 5, updatedAt: new Date(Date.now() - 2 * 60_000) },
  ]);
  const j = await (await statusRoute.GET(get("/api/watch/status"))).json();
  assert.equal(j.recorder.length, 1);
  assert.ok(j.recorder[0].ageSec >= 2399 && j.recorder[0].ageSec <= 2410, String(j.recorder[0].ageSec));
});

test("rate limit answers 429 after 120 calls a minute from one address", async () => {
  const h = { headers: { "x-real-ip": "10.77.0.1" } };
  let last = 200;
  for (let i = 0; i < 125; i++) last = (await statusRoute.GET(new Request("https://app.regenbazaar.com/api/watch/status", h))).status;
  assert.equal(last, 429);
});
