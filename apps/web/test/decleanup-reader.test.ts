// The DeCleanup reader on recorded chain and IPFS answers: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fetchCleanupForm, parseCleanupForm, MAX_FORM_BYTES } from "../src/lib/decleanup/form";
import { CleanupNotFoundError, CleanupReadError, findApprovalTx, listCleanupPhotos, readCleanup, type ChainReader } from "../src/lib/decleanup/read";
import { CLEANUP_SOURCES, isCleanupId, isCleanupSource } from "../src/lib/decleanup/sources";
import { FORM_10, FORM_10_CID, replay, replayFetch } from "./decleanup-fixtures";

const CELO = "celo-submission-v1";
const BASE = "base-cleanup-v1";

test("Celo #10: approved, 33.73 kg, 14 bags", async () => {
  const c = await readCleanup(CELO, "10", replay);
  assert.equal(c.status, "approved");
  assert.equal(c.reportedWeightKg, 33.73);
  assert.equal(c.bags, 14);
  assert.equal(c.durationMin, 270);
  assert.equal(c.areaM2, 3346.8);
  assert.equal(c.formStatus, "read");
  assert.equal(c.submitter, "0xf6ea014f47cf04ff218139c316a40fe2854b3690");
  assert.equal(c.approver, "0x7d85fcbb505d48e6176483733b62b51704e0bf95");
  assert.equal(c.approvedAt, "2026-07-06T20:57:43.000Z");
  assert.match(c.beforePhotoCid, /^bafybei/);
  assert.equal(c.verificationHash, null);
  assert.equal(c.schemaVersion, 1);
  assert.equal(c.evidenceLevel, undefined);
});

test("a rejected cleanup is read as rejected, a missing one is refused", async () => {
  const rejected = await readCleanup(CELO, "5", replay);
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.approver, null);
  await assert.rejects(readCleanup(CELO, "999", replay), CleanupNotFoundError);
  await assert.rejects(readCleanup(CELO, "1e3", replay), CleanupNotFoundError);
  await assert.rejects(readCleanup(BASE, "99", replay), CleanupNotFoundError);
});

test("a cleanup without a form has no weight", async () => {
  const c = await readCleanup(CELO, "11", replay);
  assert.equal(c.formStatus, "none");
  assert.equal(c.reportedWeightKg, undefined);
});

test("a form that cannot be fetched is reported, not guessed", async () => {
  const c = await readCleanup(CELO, "0", replay); // its form is not served by the replay
  assert.equal(c.formStatus, "unreadable");
  assert.match(c.formError ?? "", /404/);
  assert.equal(c.reportedWeightKg, undefined);
});

test("Base #2 has the same photos as Celo #11", async () => {
  const [celo, base] = await Promise.all([readCleanup(CELO, "11", replay), readCleanup(BASE, "2", replay)]);
  assert.equal(base.status, "approved");
  assert.equal(base.approver, null);
  assert.deepEqual([base.beforePhotoCid, base.afterPhotoCid], [celo.beforePhotoCid, celo.afterPhotoCid]);
});

test("every cleanup of a source is listed with its photos", async () => {
  const celo = await listCleanupPhotos(CELO, replay);
  assert.equal(celo.length, 16);
  assert.equal(celo[5].status, "rejected");
  const base = await listCleanupPhotos(BASE, replay);
  assert.deepEqual(base.map((c) => c.submissionId), ["1", "2"]);
});

test("a chain that does not answer is a read error, not 'not found'", async () => {
  await assert.rejects(readCleanup(CELO, "7", replay), CleanupReadError); // never recorded
});

test("only the listed contracts are sources", () => {
  assert.deepEqual(Object.values(CLEANUP_SOURCES).map((s) => `${s.chainId}:${s.contract}`), [
    "42220:0x2f3654f0ad8117c41185c589dcd0ea22522fe5af",
    "8453:0x69715d43ea6d46f65045fce2391d9b7f89ec819f",
  ]);
  assert.equal(isCleanupSource("toString"), false);
  assert.equal(isCleanupId("0"), true);
  for (const bad of ["", "-1", "01", "1.5", " 1", 1]) assert.equal(isCleanupId(bad), false);
});

test("pounds and square feet are converted, nonsense is dropped", () => {
  const f = parseCleanupForm({ weight: "100", weightUnit: "lbs", area: 1076.4, areaUnit: "sqft", bags: "-3", hours: "x", wasteTypes: [1, "Glass\u0000"] })!;
  assert.equal(f.reportedWeightKg, 45.36);
  assert.equal(f.areaM2, 100);
  assert.equal(f.bags, null);
  assert.equal(f.durationMin, null);
  assert.deepEqual(f.wasteTypes, ["Glass"]);
  assert.equal(parseCleanupForm({ weight: "1e9" })!.reportedWeightKg, null);
  assert.equal(parseCleanupForm({ weight: 5, weightUnit: "stone" })!.reportedWeightKg, null);
  assert.equal(parseCleanupForm([1]), null);
});

const rawCid = (body: Buffer) => {
  const bytes = Buffer.concat([Buffer.from([1, 0x55, 0x12, 0x20]), createHash("sha256").update(body).digest()]);
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, "0")).join("");
  return "b" + (bits.match(/.{1,5}/g) ?? []).map((q) => "abcdefghijklmnopqrstuvwxyz234567"[parseInt(q.padEnd(5, "0"), 2)]).join("");
};
const serving = (body: Buffer) => (async () => new Response(new Uint8Array(body))) as unknown as typeof fetch;

test("a form over the size limit is refused", async () => {
  const big = Buffer.from(JSON.stringify({ additionalNotes: "x".repeat(MAX_FORM_BYTES) }));
  const r = await fetchCleanupForm(rawCid(big), { fetch: serving(big) });
  assert.equal(r.status, "unreadable");
  assert.match((r as { error: string }).error, /larger/);
});

test("a gateway that returns another file is not believed, the next one is tried", async () => {
  assert.equal(rawCid(FORM_10), FORM_10_CID);
  let calls = 0;
  const lying = (async (url: string) => (++calls === 1 ? new Response('{"weight":"9999"}') : replayFetch(url))) as typeof fetch;
  const r = await fetchCleanupForm(`ipfs://${FORM_10_CID}`, { fetch: lying });
  assert.equal(r.status === "read" && r.form.reportedWeightKg, 33.73);
  assert.equal(calls, 2);
});

test("a form link that is not an IPFS identifier is never requested", async () => {
  const never = (async () => assert.fail("fetched")) as unknown as typeof fetch;
  for (const bad of ["https://example.com/x", "../../etc", "Qm?x=1"]) {
    assert.equal((await fetchCleanupForm(bad, { fetch: never })).status, "unreadable");
  }
});

test("a chain that hangs does not hold an approval: the search for its transaction gives up", async () => {
  const cleanup = await readCleanup("celo-submission-v1", "10", replay);
  const hung = { getBlock: () => new Promise(() => {}) } as unknown as ChainReader;
  assert.equal(await findApprovalTx(cleanup, { client: () => hung }, 50), null);
});
