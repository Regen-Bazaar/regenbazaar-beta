// "Edit and send again" for a rejected impact: real route handlers against an in-memory Postgres (PGlite).
// Only the creator's own wallet, only from "rejected", the same row (no second report), the review history kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { and, count, eq } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.IPFS_API_URL = "http://127.0.0.1:1";
process.env.VALIDATOR_AUTH = "personal";

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { createCreatorSession, CREATOR_COOKIE } = await import("../src/lib/creator-auth");
const { exampleForm, toSubmitBody, fullDescription } = await import("../src/lib/tokenize/form");
const { formOf } = await import("../src/lib/resubmit");
const editRoute = await import("../src/app/api/submissions/[id]/edit/route");
const { issueNonce } = await import("../src/lib/validator-auth");
const { SUBMIT_STATEMENT, reportResource } = await import("../src/lib/creator-constants");

const db = await getDb();
const accounts = new Map<string, ReturnType<typeof privateKeyToAccount>>();
const fresh = () => {
  const a = privateKeyToAccount(generatePrivateKey());
  accounts.set(a.address.toLowerCase(), a);
  return a.address; // checksummed, as stored for organisations
};

/** The corrected report as the form sends it: signed by its payout wallet (or `signer`), for `chainId`. */
async function signed(body: Record<string, unknown>, o: { signer?: string; chainId?: number } = {}) {
  const account = accounts.get(String(o.signer ?? body.payoutWallet).toLowerCase());
  assert.ok(account, "a wallet made by fresh()");
  const report = JSON.stringify(body);
  const now = new Date();
  const message = createSiweMessage({
    address: account.address,
    chainId: o.chainId ?? 421614,
    domain: HOST,
    nonce: await issueNonce(),
    uri: ORIGIN,
    version: "1",
    statement: SUBMIT_STATEMENT,
    resources: [reportResource(report)],
    issuedAt: now,
    expirationTime: new Date(now.getTime() + 300_000),
  });
  return { report, message, signature: await account.signMessage({ message }) };
}

function req(id: string, o: { method?: string; cookie?: string; body?: unknown; origin?: string } = {}) {
  const headers: Record<string, string> = {};
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if ((o.method ?? "GET") !== "GET") headers.origin = o.origin ?? ORIGIN;
  return new Request(`${ORIGIN}/api/submissions/${id}/edit`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const cookieFor = async (wallet: string) => `${CREATOR_COOKIE}=${await createCreatorSession(db, wallet)}`;
const get = (id: string, cookie?: string) => editRoute.GET(req(id, { cookie }), params(id));
const post = async (id: string, body: Record<string, unknown>, cookie?: string, origin?: string) =>
  editRoute.POST(req(id, { method: "POST", body: await signed(body), cookie, origin }), params(id));

let n = 0;
async function impactOf(wallet: string, status: "rejected" | "pending_verification" | "tokenized" = "rejected") {
  const [found] = await db.select().from(schema.organizations).where(eq(schema.organizations.walletAddress, wallet));
  const [org] = found
    ? [found]
    : await db
        .insert(schema.organizations)
        .values({ walletAddress: wallet, name: "Green Coast Community", slug: `gcc-${++n}-${wallet.slice(2, 8).toLowerCase()}` })
        .returning();
  const [s] = await db
    .insert(schema.impactSubmissions)
    .values({
      orgId: org.id,
      title: "Reef cleanup, Koh Tao",
      description: "We collected 200 kg of plastic.\n\nAlso, in their own words: we painted a sign",
      status,
      methodologyVersion: "v0.2",
      chainId: 421614,
      ivValue: "12.0000",
      proofLevel: "P1",
      proofLinks: ["https://example.org/old-post"],
      proofChecks: [{ url: "https://example.org/old-post", flags: [] }],
      extractedActions: [{ actionType: "waste_collected_kg", quantity: 200, unit: "kg" }],
      context: { country: "TH", periodStart: "2026-09-01", periodEnd: "2026-09-30", cost: { currency: "THB", volunteerHours: 40, hourlyValue: 60, spent: { transport: 900 } } },
      location: { lat: 10.1, lon: 99.8 },
      registryDeclaration: { standard: "none" },
    })
    .returning();
  await db.insert(schema.verifications).values({ submissionId: s.id, decision: "reject", note: "The photos carry dates from 2024, outside the period you gave." });
  await db.insert(schema.reviewState).values({ submissionId: s.id, proofStatus: "done", openedAt: new Date(), openedByName: "Paul", placeNames: ["Sairee"] });
  return s.id;
}
const row = async (id: string) => (await db.select().from(schema.impactSubmissions).where(eq(schema.impactSubmissions.id, id)))[0];
const corrected = (wallet: string) => toSubmitBody({ ...exampleForm(wallet), title: "Reef cleanup, Koh Tao (corrected dates)", links: ["https://example.org/new-post"] });

test("the creator gets the rejected impact back as a filled form", async () => {
  const w = fresh();
  const id = await impactOf(w);
  const res = await get(id, await cookieFor(w));
  assert.equal(res.status, 200);
  const b = (await res.json()) as { form: Record<string, unknown>; photos: { count: number; datedAndPlaced: boolean } };
  assert.equal(b.form.title, "Reef cleanup, Koh Tao");
  assert.equal(b.form.description, "We collected 200 kg of plastic.");
  assert.equal(b.form.otherActions, "we painted a sign");
  assert.equal(b.form.actionsFromText, b.form.description);
  assert.deepEqual(b.form.links, ["https://example.org/old-post"]);
  assert.equal(b.form.currency, "THB");
  assert.equal(b.form.hours, "40");
  assert.deepEqual(b.form.spent, { transport: "900" });
  assert.deepEqual(b.photos, { count: 0, datedAndPlaced: false });
});

test("the form sent again rebuilds the same text", async () => {
  const w = fresh();
  const id = await impactOf(w);
  const f = formOf(await row(id), "Green Coast Community", w);
  assert.equal(fullDescription(f), (await row(id)).description);
});

test("an impact stored with the earlier prefix still opens with its action in own words", async () => {
  const w = fresh();
  const old = { ...(await row(await impactOf(w))), description: "We collected 200 kg of plastic.\n\nAlso, in the creator's words: we painted a sign" };
  const f = formOf(old, "Green Coast Community", w);
  assert.deepEqual([f.description, f.otherActions], ["We collected 200 kg of plastic.", "we painted a sign"]);
});

test("no sign-in, another wallet or a foreign site cannot edit or resend", async () => {
  const owner = fresh();
  const id = await impactOf(owner);
  assert.equal((await get(id)).status, 401);
  const other = await cookieFor(fresh());
  assert.equal((await get(id, other)).status, 404);
  assert.equal((await post(id, corrected(owner), other)).status, 404);
  assert.equal((await post(id, corrected(owner), await cookieFor(owner), "https://evil.example")).status, 401);
  assert.equal((await row(id)).status, "rejected");
  assert.equal((await row(id)).title, "Reef cleanup, Koh Tao");
});

test("sending again puts the same impact back in the queue and keeps its review history", async () => {
  const w = fresh();
  const id = await impactOf(w);
  const [{ n: before }] = await db.select({ n: count() }).from(schema.impactSubmissions);
  const res = await post(id, corrected(w), await cookieFor(w));
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const s = await row(id);
  assert.equal(s.status, "pending_verification");
  assert.equal(s.title, "Reef cleanup, Koh Tao (corrected dates)");
  assert.deepEqual(s.proofLinks, ["https://example.org/new-post"]);
  assert.equal(s.proofLevel, null, "the proof level is set again by a validator");
  assert.equal(s.proofChecks, null, "old link checks do not stay with new links");
  assert.equal(s.chainId, 421614, "the network stays as first sent");
  const [{ n: after }] = await db.select({ n: count() }).from(schema.impactSubmissions);
  assert.equal(after, before, "no second report");
  const reviews = await db.select().from(schema.verifications).where(eq(schema.verifications.submissionId, id));
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].decision, "reject");
  assert.match(reviews[0].note ?? "", /2024/);
  const [st] = await db.select().from(schema.reviewState).where(eq(schema.reviewState.submissionId, id));
  assert.equal(st.proofStatus, "none", "the new proof links are read again");
  assert.equal(st.openedAt, null, "the second round is opened afresh");
  assert.deepEqual(st.placeNames, [], "place names of the old pin do not stay");
  const log = await db.select().from(schema.actionLog).where(and(eq(schema.actionLog.objectId, id), eq(schema.actionLog.action, "resubmit")));
  assert.equal(log.length, 1);
  assert.equal(log[0].actorWallet, w.toLowerCase());
  assert.deepEqual((log[0].after as { status: string }).status, "pending_verification");
});

test("only a rejected impact can be sent again, and only once per rejection", async () => {
  const w = fresh();
  const cookie = await cookieFor(w);
  const id = await impactOf(w);
  assert.equal((await post(id, corrected(w), cookie)).status, 200);
  const again = await post(id, corrected(w), cookie);
  assert.equal(again.status, 409);
  assert.equal((await get(id, cookie)).status, 409);

  const pending = await impactOf(fresh(), "pending_verification");
  const pw = (await db.select({ w: schema.organizations.walletAddress }).from(schema.organizations).innerJoin(schema.impactSubmissions, eq(schema.impactSubmissions.orgId, schema.organizations.id)).where(eq(schema.impactSubmissions.id, pending)))[0].w;
  assert.equal((await post(pending, corrected(pw), await cookieFor(pw))).status, 409);
  assert.equal((await row(pending)).title, "Reef cleanup, Koh Tao");
});

test("a listed impact is never sent again", async () => {
  const w = fresh();
  const id = await impactOf(w);
  await db.insert(schema.listings).values({ submissionId: id, chainId: 421614, tokenId: String(900000 + n), totalIvWei: "1", maxEditions: 10, pricePerEdition: "1", currency: "0x0000000000000000000000000000000000000000", beneficiary: w.toLowerCase(), easUid: `0x${"2".repeat(64)}`, metadataUri: "ipfs://x" });
  assert.equal((await post(id, corrected(w), await cookieFor(w))).status, 409);
  assert.equal((await row(id)).status, "rejected");
});

test("the payout wallet cannot change on the way back", async () => {
  const w = fresh();
  const id = await impactOf(w);
  const res = await post(id, corrected(fresh()), await cookieFor(w));
  assert.equal(res.status, 422);
  assert.equal((await row(id)).status, "rejected");
});

test("gallery links kept only in the gallery stay when the form sends none", async () => {
  const w = fresh();
  const id = await impactOf(w);
  await db.update(schema.impactSubmissions).set({ mediaUris: ["https://example.org/gallery/1"] }).where(eq(schema.impactSubmissions.id, id));
  assert.equal((await post(id, corrected(w), await cookieFor(w))).status, 200);
  assert.deepEqual((await row(id)).mediaUris, ["https://example.org/gallery/1"]);
});

test("the impact page offers sending again only for an impact of the current method", async () => {
  const { canResubmit } = await import("../src/lib/resubmit");
  const w = fresh();
  const id = await impactOf(w);
  const older = await impactOf(w);
  const none = await impactOf(w);
  await db.update(schema.impactSubmissions).set({ methodologyVersion: "v0.1" }).where(eq(schema.impactSubmissions.id, older));
  await db.update(schema.impactSubmissions).set({ methodologyVersion: null }).where(eq(schema.impactSubmissions.id, none));
  assert.equal(await canResubmit(db, id, w), true);
  assert.equal(await canResubmit(db, older, w), false);
  assert.equal(await canResubmit(db, none, w), false);
  assert.equal(await canResubmit(db, id, null), false);
});

test("My impacts offers sending again only for a rejected impact of the current method", async () => {
  const { creatorImpacts } = await import("../src/lib/creator-screen");
  const w = fresh();
  const id = await impactOf(w);
  const old = await impactOf(w);
  const v01 = await impactOf(w);
  await db.update(schema.impactSubmissions).set({ methodologyVersion: null }).where(eq(schema.impactSubmissions.id, old));
  await db.update(schema.impactSubmissions).set({ methodologyVersion: "v0.1" }).where(eq(schema.impactSubmissions.id, v01));
  const rows = await creatorImpacts(db, w.toLowerCase());
  assert.equal(rows.find((r) => r.submissionId === id)?.canResubmit, true);
  assert.equal(rows.find((r) => r.submissionId === old)?.canResubmit, false);
  assert.equal(rows.find((r) => r.submissionId === v01)?.canResubmit, false);
});

test("sending again needs the payout wallet's signature over the corrected report, on the impact's network", async () => {
  const w = fresh();
  const id = await impactOf(w);
  const cookie = await cookieFor(w);
  const raw = (body: unknown) => editRoute.POST(req(id, { method: "POST", body, cookie }), params(id));
  assert.equal((await raw(corrected(w))).status, 401, "the old unsigned body");
  const env = await signed(corrected(w));
  assert.equal((await raw({ ...env, report: JSON.stringify({ ...corrected(w), title: "Changed after signing" }) })).status, 401);
  assert.equal((await raw(await signed(corrected(w), { chainId: 11155111 }))).status, 401, "another network");
  assert.equal((await row(id)).status, "rejected");
  assert.equal((await raw(env)).status, 200);
  const s = await row(id);
  assert.equal(s.submittedBy, w.toLowerCase());
  assert.equal(s.submitMessage, env.message);
  assert.equal(s.submitSignature, env.signature);
  assert.equal(s.submitReport, env.report);
});

test("photos kept with the impact count toward the expected level in the edit preview", async () => {
  const { expectedLevel } = await import("../src/lib/tokenize/form");
  const w = fresh();
  const id = await impactOf(w);
  const file = { originalFile: "o.jpg", publicFile: "p.jpg", mime: "image/jpeg", bytes: 10, consent: true };
  await db.insert(schema.media).values({ submissionId: id, ...file, takenAt: new Date("2026-09-10"), lat: "10.1", lon: "99.8" });
  await db.insert(schema.media).values({ submissionId: id, ...file, position: 1 });
  const b = (await (await get(id, await cookieFor(w))).json()) as { form: { links: string[]; photos: [] }; photos: { count: number; datedAndPlaced: boolean } };
  assert.deepEqual(b.photos, { count: 2, datedAndPlaced: true });
  assert.equal(expectedLevel(b.form), 1, "one link alone");
  assert.equal(expectedLevel(b.form, new Set(), b.photos), 2, "one link and a kept photo with date and place");
  assert.equal(expectedLevel(b.form, new Set(), { count: 2, datedAndPlaced: false }), 1);
});

test("an impact from before networks is sent again only with a signature for the default network", async () => {
  const { DEFAULT_NETWORK_KEY, getNetwork } = await import("../src/lib/networks");
  const w = fresh();
  const id = await impactOf(w);
  await db.update(schema.impactSubmissions).set({ chainId: null }).where(eq(schema.impactSubmissions.id, id));
  const cookie = await cookieFor(w);
  const raw = async (chainId: number) => editRoute.POST(req(id, { method: "POST", body: await signed(corrected(w), { chainId }), cookie }), params(id));
  const fallback = getNetwork(DEFAULT_NETWORK_KEY).chain.id;
  assert.equal((await raw(fallback === 1 ? 10 : 1)).status, 401);
  const b = (await (await get(id, cookie)).json()) as { chainId: number };
  assert.equal(b.chainId, fallback, "the edit form names the network to sign for");
  assert.equal((await raw(fallback)).status, 200);
});

test("the validators' queue takes a resent impact from the moment it was sent again", async () => {
  const { createSession, SESSION_COOKIE } = await import("../src/lib/validator-auth");
  const queueRoute = await import("../src/app/api/review/queue/route");
  const [u] = await db.insert(schema.users).values({ walletAddress: fresh().toLowerCase(), role: "admin", displayName: "Q" }).returning();
  const cookie = `${SESSION_COOKIE}=${await createSession(u.id)}`;
  const w = fresh();
  const resent = await impactOf(w);
  await db.update(schema.impactSubmissions).set({ createdAt: new Date("2026-01-01") }).where(eq(schema.impactSubmissions.id, resent));
  const waiting = await impactOf(fresh(), "pending_verification");
  await db.update(schema.impactSubmissions).set({ createdAt: new Date("2026-06-01") }).where(eq(schema.impactSubmissions.id, waiting));
  assert.equal((await post(resent, corrected(w), await cookieFor(w))).status, 200);
  const res = await queueRoute.GET(new Request(`${ORIGIN}/api/review/queue?tab=waiting`, { headers: { cookie } }));
  assert.equal(res.status, 200);
  const { rows } = (await res.json()) as { rows: { id: string; sentAgain: boolean; sentAt: string; createdAt: string }[] };
  const ids = rows.map((r) => r.id);
  assert.ok(ids.indexOf(waiting) < ids.indexOf(resent), "the one waiting since June goes before the one sent again today");
  const r = rows.find((x) => x.id === resent)!;
  assert.equal(r.sentAgain, true);
  assert.ok(new Date(r.sentAt) > new Date(r.createdAt));
  assert.equal(rows.find((x) => x.id === waiting)!.sentAgain, false);
});

/** A waiting impact a validator asked more proof for (the latest decision is request_info). */
async function askedImpactOf(wallet: string) {
  const id = await impactOf(wallet, "pending_verification");
  // The earlier decision happened before the request: the request is the latest one.
  await db.update(schema.verifications).set({ createdAt: new Date(Date.now() - 60_000) }).where(eq(schema.verifications.submissionId, id));
  await db.insert(schema.verifications).values({ submissionId: id, decision: "request_info", note: "Please add a photo of the collected bags with the date.", createdAt: new Date(Date.now() - 30_000) });
  return id;
}

test("the creator answers a request for more proof by sending the impact again, signed, once", async () => {
  const { creatorImpacts } = await import("../src/lib/creator-screen");
  const w = fresh();
  const id = await askedImpactOf(w);
  const cookie = await cookieFor(w);
  let mine = (await creatorImpacts(db, w.toLowerCase())).find((r) => r.submissionId === id);
  assert.equal(mine?.notice?.kind, "asked");
  assert.equal(mine?.canResubmit, true);
  assert.equal((await get(id, cookie)).status, 200);
  const res = await post(id, corrected(w), cookie);
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const s = await row(id);
  assert.equal(s.status, "pending_verification");
  assert.deepEqual(s.proofLinks, ["https://example.org/new-post"]);
  assert.equal(s.submittedBy, w.toLowerCase());
  const [log] = await db.select().from(schema.actionLog).where(and(eq(schema.actionLog.objectId, id), eq(schema.actionLog.action, "resubmit")));
  assert.ok(log, "the validator sees it was sent again");
  mine = (await creatorImpacts(db, w.toLowerCase())).find((r) => r.submissionId === id);
  assert.equal(mine?.notice, null, "the request is answered");
  assert.equal(mine?.canResubmit, false);
  assert.equal((await post(id, corrected(w), cookie)).status, 409, "a second answer waits for the validator");
});

test("a waiting impact nobody asked about cannot be edited, nor someone else's asked impact", async () => {
  const w = fresh();
  const plain = await impactOf(w, "pending_verification");
  await db.delete(schema.verifications).where(eq(schema.verifications.submissionId, plain));
  assert.equal((await post(plain, corrected(w), await cookieFor(w))).status, 409);
  const other = fresh();
  const asked = await askedImpactOf(other);
  assert.equal((await post(asked, corrected(w), await cookieFor(w))).status, 404);
});
