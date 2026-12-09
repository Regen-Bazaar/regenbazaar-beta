// Pause, suspension and end as separate states (partner programme step 8). Real route handlers on an in-memory
// Postgres (PGlite). An owner pauses new impacts (signed, at once) and asks for the end (signed; an admin ends it); an
// admin closes, reopens, suspends, resumes and ends. Only a suspension stops sales.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;
delete process.env.VALIDATOR_AUTH; // shared access code: an admin move carries no wallet signature
process.env.ADMIN_TOKEN = "shared-code-for-tests-0123456789";

const ORIGIN = "https://app.regenbazaar.com";
const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { issueNonce } = await import("../src/lib/validator-auth");
const { createCreatorSession } = await import("../src/lib/creator-auth");
const { ownerMoveText } = await import("../src/lib/partner-state-text");
const { loadCabinet } = await import("../src/lib/partner-cabinet");
const { partnerState } = await import("../src/lib/partner-public");
const { moveError } = await import("../src/lib/partner-state");
const stateRoute = await import("../src/app/api/partner/[id]/state/route");
const adminRoute = await import("../src/app/api/partners/[id]/route");

const db = await getDb();
const fresh = () => privateKeyToAccount(generatePrivateKey());
const lc = (a: string) => a.toLowerCase();
let ip = 0;
function req(url: string, o: { method?: string; cookie?: string; body?: unknown; admin?: boolean } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.17.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if (o.admin) headers["x-admin-token"] = process.env.ADMIN_TOKEN!;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

let n = 0;
async function partner(o: Partial<typeof schema.partners.$inferInsert> = {}) {
  n += 1;
  const [p] = await db.insert(schema.partners).values({ name: `Swim network ${n}`, slug: `states-${n}`, payoutAddress: lc(fresh().address), feeBps: 250, public: true, ...o }).returning();
  return p;
}
async function person(partnerId: string, role: "owner" | "member", name: string) {
  const account = fresh();
  await db.insert(schema.partnerMembers).values({ partnerId, wallet: lc(account.address), role, name });
  return { account, cookie: `rb_creator=${await createCreatorSession(db, account.address)}` };
}
type Person = Awaited<ReturnType<typeof person>>;

async function ask(p: { id: string; name: string }, who: Person, action: "pause" | "end" | "cancel_end", o: { reason?: string; signer?: ReturnType<typeof fresh>; nonce?: string } = {}) {
  const nonce = o.nonce ?? (await issueNonce());
  const reason = o.reason ?? "";
  const text = ownerMoveText({ move: action === "pause" ? "pause" : "end", partner: p.name, partnerId: p.id, reason: action === "end" ? reason : "", nonce });
  const signature = action === "cancel_end" ? undefined : await (o.signer ?? who.account).signMessage({ message: text });
  return stateRoute.POST(req(`/api/partner/${p.id}/state`, { method: "POST", cookie: who.cookie, body: { action, reason, nonce, signature } }), params(p.id));
}
const move = (id: string, body: Record<string, unknown>) => adminRoute.PATCH(req(`/api/partners/${id}`, { method: "PATCH", admin: true, body }), params(id));
const row = async (id: string) => (await db.select().from(schema.partners).where(eq(schema.partners.id, id)))[0];
const lines = async (action: string, id: string) => (await db.select().from(schema.actionLog)).filter((l) => l.action === action && l.objectId === id);

test("an owner pauses new impacts with a signature of their own wallet: sales go on, who and when are kept", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const res = await ask(p, lan, "pause");
  assert.equal(res.status, 200);
  const r = await row(p.id);
  assert.equal(r.status, "closed");
  assert.equal(r.active, true); // the purchase route reads this flag: sales continue
  assert.equal(partnerState(r), "closed");
  assert.equal(r.stateByName, "Lan Pham");
  assert.equal(r.stateBy, lc(lan.account.address));
  assert.equal(r.stateSource, "partner");
  assert.ok(r.stateAt);
  const log = await lines("partner_close", p.id);
  assert.equal(log.length, 1);
  assert.equal((log[0].signed as { wallet: string }).wallet, lc(lan.account.address));
  const cab = await loadCabinet(db, p.id);
  assert.equal(cab?.partner.state, "closed");
  assert.deepEqual(cab?.partner.changed && { by: cab.partner.changed.by, byPartner: cab.partner.changed.byPartner }, { by: "Lan Pham", byPartner: true });
});

test("refusals: a stranger, a member who is not an owner, no signature, someone else's signature, a spent nonce", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const mem = await person(p.id, "member", "Duc Vo");
  const stranger = await person((await partner()).id, "owner", "Other");
  assert.equal((await ask(p, stranger, "pause")).status, 404);
  assert.equal((await ask(p, mem, "pause")).status, 403);
  assert.equal((await ask(p, mem, "end")).status, 403);
  const unsigned = await stateRoute.POST(req(`/api/partner/${p.id}/state`, { method: "POST", cookie: lan.cookie, body: { action: "pause" } }), params(p.id));
  assert.equal(unsigned.status, 401);
  assert.equal((await ask(p, lan, "pause", { signer: fresh() })).status, 401);
  const nonce = await issueNonce();
  assert.equal((await ask(p, lan, "pause", { nonce })).status, 200);
  await db.update(schema.partners).set({ status: "active", stateAt: null }).where(eq(schema.partners.id, p.id));
  assert.equal((await ask(p, lan, "pause", { nonce })).status, 401);
  assert.equal((await lines("partner_close", p.id)).length, 1);
  assert.equal((await row(p.id)).status, "active");
});

test("an owner cannot pause twice, nor pause a suspended or ended partner", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  assert.equal((await ask(p, lan, "pause")).status, 200);
  assert.match(await errorOf(await ask(p, lan, "pause")), /already paused/);
  const q = await partner({ status: "suspended", active: false });
  const lanQ = await person(q.id, "owner", "Lan");
  assert.equal((await ask(q, lanQ, "pause")).status, 409);
  assert.equal((await ask(q, lanQ, "end")).status, 409); // ending a suspended partner would put its impacts on sale
  const e = await partner({ status: "ended" });
  const lanE = await person(e.id, "owner", "Lan");
  assert.equal((await ask(e, lanE, "pause")).status, 409);
  assert.equal((await ask(e, lanE, "end")).status, 409);
});

test("the end is asked by an owner (signed, once, can be taken back) and decided by an admin; sales never stop", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const duc = await person(p.id, "owner", "Duc Vo");
  assert.equal((await ask(p, lan, "end", { reason: "x" })).status, 422); // too short to be a reason
  assert.equal((await ask(p, lan, "end", { reason: "We closed the swim club." })).status, 200);
  assert.equal((await ask(p, duc, "end")).status, 409); // one open ask at a time
  assert.equal((await row(p.id)).status, "active"); // asking changes nothing by itself
  let cab = await loadCabinet(db, p.id);
  assert.equal(cab?.partner.endAsk?.by, "Lan Pham");
  assert.equal(cab?.partner.endAsk?.reason, "We closed the swim club.");
  assert.equal((await ask(p, duc, "cancel_end")).status, 200);
  assert.equal((await ask(p, duc, "cancel_end")).status, 409);
  assert.equal((await loadCabinet(db, p.id))?.partner.endAsk, null);
  assert.equal((await ask(p, duc, "end")).status, 200);

  const noReason = await move(p.id, { move: "end", reason: "" });
  assert.equal(noReason.status, 422);
  const ended = await move(p.id, { move: "end", reason: "Asked by the owners, closed together." });
  assert.equal(ended.status, 200);
  const r = await row(p.id);
  assert.equal(r.status, "ended");
  assert.equal(r.active, true); // sales of its impacts go on
  assert.ok(r.endedAt);
  assert.equal(partnerState(r), "ended");
  const [open] = await db.select().from(schema.partnerRequests).where(eq(schema.partnerRequests.partnerId, p.id));
  assert.ok(open);
  assert.equal((await db.select().from(schema.partnerRequests).where(eq(schema.partnerRequests.status, "open"))).filter((x) => x.partnerId === p.id).length, 0);
  assert.equal((await lines("partner_end", p.id)).length, 1);
  cab = await loadCabinet(db, p.id);
  assert.equal(cab?.partner.state, "ended");
  assert.equal(cab?.partner.changed?.reason, "Asked by the owners, closed together.");
  assert.equal((await move(p.id, { move: "reopen" })).status, 409); // nothing changes an ended partnership
  assert.equal((await move(p.id, { move: "suspend", reason: "Not allowed after the end." })).status, 409);
});

test("an admin moves a partner: close, reopen; suspend needs a reason and stops sales; the stop is lifted before an end", async () => {
  const p = await partner();
  assert.equal((await move(p.id, { move: "reopen" })).status, 409); // not paused
  assert.equal((await move(p.id, { move: "resume" })).status, 409); // not stopped
  assert.equal((await move(p.id, { move: "fly" })).status, 422);
  assert.equal((await move(p.id, { move: "close", reason: "" })).status, 200);
  let r = await row(p.id);
  assert.deepEqual([r.status, r.active, r.stateSource, r.stateReason], ["closed", true, "admin", null]);
  assert.equal((await move(p.id, { move: "reopen" })).status, 200);
  r = await row(p.id);
  assert.deepEqual([r.status, r.stateAt, r.stateBy, r.stateReason], ["active", null, null, null]); // clean again

  assert.equal((await move(p.id, { move: "suspend", reason: "" })).status, 422);
  assert.equal((await move(p.id, { move: "suspend", reason: "ok" })).status, 422);
  assert.equal((await move(p.id, { move: "suspend", reason: "Two lessons name a teacher who was not there." })).status, 200);
  r = await row(p.id);
  assert.deepEqual([r.status, r.active, partnerState(r)], ["suspended", false, "suspended"]); // only this stops sales
  assert.equal(r.stateReason, "Two lessons name a teacher who was not there.");
  const cab = await loadCabinet(db, p.id);
  assert.equal(cab?.partner.state, "suspended");
  assert.equal(cab?.partner.changed?.reason, "Two lessons name a teacher who was not there.");
  assert.ok(cab?.partner.stoppedAt);
  assert.equal((await move(p.id, { move: "close" })).status, 409);
  const end = await move(p.id, { move: "end", reason: "Cannot end while stopped." });
  assert.equal(end.status, 409);
  assert.match(await errorOf(end), /resume/);
  assert.equal((await move(p.id, { move: "resume" })).status, 200);
  r = await row(p.id);
  assert.deepEqual([r.status, r.active], ["active", true]);
  assert.equal((await lines("partner_suspend", p.id)).length, 1);
  assert.equal((await lines("partner_resume", p.id)).length, 1);
});

test("a partner that is not yet active cannot be moved, and a reason the wording check refuses is refused", async () => {
  for (const status of ["invited", "accepted"]) {
    const p = await partner({ status, active: false });
    for (const m of ["close", "suspend", "end"]) assert.equal((await move(p.id, { move: m, reason: "A reason that is long enough." })).status, 409, `${status} ${m}`);
    assert.equal(moveError({ status, active: false }, "close"), "this partner has not been activated yet");
  }
  const p = await partner();
  assert.equal((await move(p.id, { move: "end", reason: "x ".repeat(200) })).status, 422); // over the length limit
  assert.equal((await row(p.id)).status, "active");
});

test("a legacy row (stopped before step 8: active false, no reason stored) still reads as suspended and can be resumed", async () => {
  const p = await partner({ status: "suspended", active: false });
  assert.equal(partnerState(await row(p.id)), "suspended");
  assert.equal((await move(p.id, { move: "resume" })).status, 200);
  assert.equal(partnerState(await row(p.id)), "active");
});

test("while a partner is stopped, a claim that waits for its answer shows as on hold", async () => {
  const p = await partner({ status: "suspended", active: false });
  const org = (await db.insert(schema.organizations).values({ name: "Blue Lane Swim Club", slug: "blue-lane-swim-club", walletAddress: lc(fresh().address) }).returning())[0];
  await db.insert(schema.impactSubmissions).values({ orgId: org.id, title: "Swimming lessons", description: "x", status: "pending_verification", claimedPartnerId: p.id } as typeof schema.impactSubmissions.$inferInsert);
  const cab = await loadCabinet(db, p.id);
  assert.equal(cab?.claims.length, 1);
  assert.equal(cab?.claims[0].state, "hold");
  assert.equal(cab?.claims[0].why, "It waits until your sales open again");
});
