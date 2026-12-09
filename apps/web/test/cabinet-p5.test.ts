// Validator cabinet in the new look (redesign phase 5): what the screens read, who may read it, and what the pages
// must and must not contain. Real route handlers against an in-memory Postgres (PGlite); nothing touches the network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";
process.env.ADMIN_TOKEN = "shared-code-for-tests-0123456789";
process.env.IPFS_API_URL = "http://127.0.0.1:1";
delete process.env.OPERATOR_PRIVATE_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.DEEPSEEK_API_KEY;

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { signApproval } = await import("./sign-approval");
const nonceRoute = await import("../src/app/api/auth/nonce/route");
const signInRoute = await import("../src/app/api/auth/sign-in/route");
const verificationsRoute = await import("../src/app/api/verifications/route");
const queueRoute = await import("../src/app/api/review/queue/route");
const workspaceRoute = await import("../src/app/api/review/[id]/route");
const partnersRoute = await import("../src/app/api/partners/route");
const validatorsRoute = await import("../src/app/api/validators/route");
const logRoute = await import("../src/app/api/action-log/route");
const draftRoute = await import("../src/app/api/review/[id]/draft/route");
const { parseDraft } = await import("../src/lib/review-draft");
const { inPeriod, distanceM } = await import("../src/lib/photo-checks");
const { proofDeps } = await import("../src/lib/review");

const db = await getDb();
let ipCounter = 0;
function req(url: string, o: { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...o.headers };
  ipCounter += 1;
  headers["x-real-ip"] = `10.${Math.floor(ipCounter / 65000)}.${Math.floor(ipCounter / 250) % 250}.${ipCounter % 250}`;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function addUser(role: "validator" | "admin", name: string = role) {
  const account = privateKeyToAccount(generatePrivateKey());
  const [u] = await db.insert(schema.users).values({ walletAddress: account.address.toLowerCase(), displayName: name, role }).returning();
  const nonce = ((await (await nonceRoute.POST(req("/api/auth/nonce", { method: "POST" }))).json()) as { nonce: string }).nonce;
  const now = new Date();
  const message = createSiweMessage({ address: account.address, chainId: 421614, domain: HOST, nonce, uri: ORIGIN, version: "1", statement: "Sign in to Regen Bazaar as validator", issuedAt: now, expirationTime: new Date(now.getTime() + 300_000) });
  const res = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: { message, signature: await account.signMessage({ message }) } }));
  assert.equal(res.status, 200);
  return { id: u.id, account, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}

async function wipe() {
  for (const t of ["action_log", "ai_runs", "proof_pages", "review_notes", "review_state", "verifications", "validator_sessions", "auth_nonces", "review_drafts", "listings", "impact_submissions", "organizations", "users"]) {
    await db.execute(sql.raw(`delete from ${t}`));
  }
  proofDeps.fetcher = async () => {
    throw new Error("offline in tests"); // no test touches the network unless it installs its own fake site
  };
  proofDeps.factExtractor = null;
  proofDeps.awaitOpenFetch = true; // the open route waits for its background fetch, so no test leaks work into the next
}
beforeEach(wipe);

async function org(n: string) {
  const [o] = await db.insert(schema.organizations).values({ walletAddress: `0x${n.padStart(40, "0")}`, name: `Org ${n}`, slug: `org-${n}` }).returning();
  return o;
}
async function impact(orgId: string, o: Partial<typeof schema.impactSubmissions.$inferInsert> = {}) {
  const [s] = await db
    .insert(schema.impactSubmissions)
    .values({
      orgId, title: "Beach cleanup", description: "We collected 380 kg of plastic on Koh Phangan", status: "pending_verification", ivValue: "20",
      methodologyVersion: "v0.2", extractedActions: [{ actionType: "waste_collected_kg", quantity: 380, unit: "kg" }],
      context: { periodStart: "2026-06-01", periodEnd: "2026-06-30", country: "TH" }, proofLinks: ["https://example.org/post/1"], mediaUris: ["https://example.org/photo.jpg"], ...o,
    })
    .returning();
  return s;
}

const json = async (r: Response) => (await r.json()) as Record<string, any>;
const src = (p: string) => readFileSync(join(import.meta.dirname, "../src", p), "utf8");

test("queue rows carry the goal numbers for the emblem; decided rows carry the tRWI number and partner share", async () => {
  const a = await addUser("admin", "Ann");
  const o = await org("c1");
  const w = await impact(o.id, { frameworkTags: { sdg: ["SDG-14", "SDG-13"], ebf: [] } });
  const d = await impact(o.id, { title: "Done", status: "tokenized", proofLevel: "P2" });
  const [p] = await db.insert(schema.partners).values({ name: "Reef Friends", payoutAddress: "0x" + "2".repeat(40), feeBps: 250 }).returning();
  await db.insert(schema.listings).values({
    submissionId: d.id, chainId: 421614, tokenId: "7", beneficiary: o.walletAddress, totalIvWei: "1", maxEditions: 100, pricePerEdition: "1",
    currency: "0x" + "0".repeat(40), easUid: "0x" + "a".repeat(64), metadataUri: "ipfs://x", nonce: 1, partnerId: p.id,
  } as never);
  await db.insert(schema.verifications).values({ submissionId: d.id, decision: "approve", validatorId: a.id } as never);
  const waiting = await json(await queueRoute.GET(req("/api/review/queue", { cookie: a.cookie })));
  assert.deepEqual(waiting.rows.find((r: any) => r.id === w.id).sdgs, [14, 13]);
  const decided = await json(await queueRoute.GET(req("/api/review/queue?tab=decided", { cookie: a.cookie })));
  const row = decided.rows.find((r: any) => r.id === d.id);
  assert.equal(row.listing.tokenId, "7");
  assert.equal(row.listing.partnerFeeBps, 250);
});

test("partner list: every validator reads it with editions bought; only an admin may change it", async () => {
  const v = await addUser("validator", "Val");
  const o = await org("c2");
  const d = await impact(o.id, { status: "tokenized" });
  const [p] = await db.insert(schema.partners).values({ name: "Reef Friends", payoutAddress: "0x" + "2".repeat(40), feeBps: 250 }).returning();
  await db.insert(schema.listings).values({
    submissionId: d.id, chainId: 421614, tokenId: "9", beneficiary: o.walletAddress, totalIvWei: "1", maxEditions: 100, pricePerEdition: "1",
    currency: "0x" + "0".repeat(40), easUid: "0x" + "b".repeat(64), metadataUri: "ipfs://x", nonce: 2, partnerId: p.id,
  } as never);
  const list = await partnersRoute.GET(req("/api/partners", { cookie: v.cookie }));
  assert.equal(list.status, 200);
  const l = (await list.json())[0].listings[0];
  assert.equal(l.maxEditions, 100);
  assert.ok(l.sold === 0 || l.sold === null, "sold is a count from the purchase record, or null when unreadable");
  assert.equal((await partnersRoute.POST(req("/api/partners", { method: "POST", cookie: v.cookie, body: { name: "X", payoutAddress: "0x" + "3".repeat(40), feeBps: 100 } }))).status, 403);
});

test("a validator never receives team data or other people's log lines from the server", async () => {
  const a = await addUser("admin", "Ann");
  const v = await addUser("validator", "Val");
  assert.equal((await validatorsRoute.GET(req("/api/validators", { cookie: v.cookie }))).status, 403);
  assert.equal((await validatorsRoute.GET(req("/api/validators"))).status, 401);
  const lines = await json(await logRoute.GET(req(`/api/action-log?person=${a.id}`, { cookie: v.cookie })));
  assert.ok(Array.isArray(lines) && lines.length > 0);
  for (const l of lines as unknown as { actorId: string }[]) assert.equal(l.actorId, v.id);
});

test("screens: two queue tabs only; Team and partner actions only for an admin; no AI reading block", () => {
  const queue = src("app/verify/page.tsx");
  assert.match(queue, />\s*Waiting/);
  assert.match(queue, />\s*Decided/);
  assert.doesNotMatch(queue, /Second look|Waiting for the creator/);
  const bar = src("components/ValidatorBar.tsx");
  assert.match(bar, /admin && tab\("team"/);
  const partners = src("app/verify/partners/page.tsx");
  for (const action of ["Stop its sales", "Resume sales", "Detach", "Invite a partner", "Check and activate", "Add partner"]) assert.ok(partners.includes(action));
  assert.match(partners, /isAdmin && p\.listings\.length > 0/);
  assert.match(partners, /!denied && !apps && isAdmin && me\.mode === "personal" && \(/); // invite a partner
  assert.match(partners, /!denied && !apps && isAdmin && me\.mode === "shared" && \(/); // the old form, shared access code only
  assert.match(partners, /isAdmin && me\.mode === "personal" && p\.status === "accepted"/);
  const team = src("app/verify/team/page.tsx");
  assert.match(team, /fetch\("\/api\/validators", \{ headers: sharedHeaders\(\) \}\)/);
});

// ---- review drafts (next version 2.1) ----------------------------------------------------------------------------

const DRAFT = { ticks: ["photos_date_place"], level: "P2", esm: "1.3", partnerId: "", reason: "Two dated posts", note: "Call the school" };
const putDraft = (id: string, cookie: string | undefined, body: unknown) => draftRoute.PUT(req(`/api/review/${id}/draft`, { method: "PUT", cookie, body }), params(id));
const getDraft = (id: string, cookie?: string) => draftRoute.GET(req(`/api/review/${id}/draft`, { cookie }), params(id));

test("draft: no session is refused; the author reads it back; another validator does not; an admin sees who has one", async () => {
  const o = await org("d1");
  const s = await impact(o.id);
  assert.equal((await putDraft(s.id, undefined, DRAFT)).status, 401);
  assert.equal((await getDraft(s.id)).status, 401);
  const a = await addUser("validator", "Ann");
  const b = await addUser("validator", "Bob");
  const admin = await addUser("admin", "Ada");
  const put = await putDraft(s.id, a.cookie, DRAFT);
  assert.equal(put.status, 200);
  assert.ok((await json(put)).savedAt);
  const mine = await json(await getDraft(s.id, a.cookie));
  assert.deepEqual(mine.draft, DRAFT);
  assert.deepEqual(mine.others, []);
  const theirs = await json(await getDraft(s.id, b.cookie));
  assert.equal(theirs.draft, null);
  assert.deepEqual(theirs.others, [], "a validator never sees other people's drafts");
  const adm = await json(await getDraft(s.id, admin.cookie));
  assert.equal(adm.others.length, 1);
  assert.equal(adm.others[0].by, "Ann");
});

test("draft: saving changes nothing else (impact, decisions, log); limits and shape are checked", async () => {
  const o = await org("d2");
  const s = await impact(o.id);
  const a = await addUser("validator", "Ann");
  const count = async () => [
    (await db.select().from(schema.actionLog)).length,
    (await db.select().from(schema.verifications)).length,
    JSON.stringify(await db.select().from(schema.impactSubmissions).where(eq(schema.impactSubmissions.id, s.id))),
  ];
  const before = await count();
  assert.equal((await putDraft(s.id, a.cookie, DRAFT)).status, 200);
  assert.equal((await putDraft(s.id, a.cookie, { ...DRAFT, level: "P3" })).status, 200);
  assert.deepEqual(await count(), before);
  assert.equal((await putDraft(s.id, a.cookie, { ...DRAFT, note: "x".repeat(4001) })).status, 422);
  assert.equal((await putDraft(s.id, a.cookie, { ...DRAFT, reason: "x".repeat(2001) })).status, 422);
  assert.equal((await putDraft(s.id, a.cookie, { ...DRAFT, level: "P9" })).status, 422);
  assert.equal((await putDraft(s.id, a.cookie, { ...DRAFT, ticks: ["approve_now"] })).status, 422);
  assert.equal((await putDraft(s.id, a.cookie, { ...DRAFT, partnerId: "'; drop table users; --" })).status, 422);
  assert.equal((await db.select().from(schema.reviewDrafts)).length, 1, "one draft per validator and impact");
  assert.equal(parseDraft(null).ok, false);
});

test("draft: gone once the impact is decided, and cannot be saved after", async () => {
  const o = await org("d3");
  const s = await impact(o.id);
  const a = await addUser("validator", "Ann");
  const r = await addUser("admin", "Ada");
  assert.equal((await putDraft(s.id, a.cookie, DRAFT)).status, 200);
  const res = await verificationsRoute.POST(req("/api/verifications", { method: "POST", cookie: r.cookie, body: { submissionId: s.id, decision: "reject", note: "Not real work" } }));
  assert.equal(res.status, 200);
  assert.equal((await json(await getDraft(s.id, a.cookie))).draft, null);
  assert.equal((await db.select().from(schema.reviewDrafts)).length, 0);
  assert.equal((await putDraft(s.id, a.cookie, DRAFT)).status, 409);
});

test("draft: a request for more proof makes older drafts stale; an empty draft removes it", async () => {
  const o = await org("d4");
  const s = await impact(o.id);
  const a = await addUser("validator", "Ann");
  assert.equal((await putDraft(s.id, a.cookie, DRAFT)).status, 200);
  await db.update(schema.reviewDrafts).set({ updatedAt: new Date(Date.now() - 60_000) });
  await verificationsRoute.POST(req("/api/verifications", { method: "POST", cookie: a.cookie, body: { submissionId: s.id, decision: "request_info", note: "Add a dated photo" } }));
  assert.equal((await json(await getDraft(s.id, a.cookie))).draft, null);
  assert.equal((await putDraft(s.id, a.cookie, DRAFT)).status, 200);
  assert.equal((await putDraft(s.id, a.cookie, { ticks: [], level: "", esm: "", partnerId: "", reason: "", note: "" })).status, 200);
  assert.equal((await db.select().from(schema.reviewDrafts)).length, 0);
});

test("photo marks: date in the period and distance from the pin", () => {
  assert.equal(inPeriod("2026-03-08T09:14:00Z", { start: "2026-03-01", end: "2026-03-31" }), true);
  assert.equal(inPeriod("2026-05-08T09:14:00Z", { start: "2026-03-01", end: "2026-03-31" }), false);
  assert.equal(inPeriod("2026-03-08T09:14:00Z", {}), null);
  const d = distanceM({ lat: 9.787, lon: 100.058 }, { lat: 9.7873, lon: 100.058 });
  assert.ok(d > 25 && d < 40, String(d));
});

test("review page: the edition line, the decision fields unchanged, no AI reading block", () => {
  const page = src("app/verify/[id]/page.tsx") + src("app/verify/[id]/Decision.tsx");
  assert.ok(page.includes("Level 1: 25 editions on sale. Level 2 or higher: all 100."));
  for (const f of ["submissionId: id", "decision,", "note: draftRef.current.reason", "proofLevel: draftRef.current.level", "esm: draftRef.current.esm", "partnerId: partnerId || undefined", "internalNote"]) assert.ok(page.includes(f), f);
  assert.match(page, /fetch\("\/api\/verifications"/);
  assert.doesNotMatch(page, /AI reading|recommends level|"Right"|"Wrong"|>\s*Right\s*<|>\s*Wrong\s*</);
});

test("draft: an approval that failed to list keeps the draft for the next try", async () => {
  const o = await org("d5");
  const s = await impact(o.id, { proofLevel: "P1" });
  const a = await addUser("validator", "Ann");
  assert.equal((await putDraft(s.id, a.cookie, DRAFT)).status, 200);
  await db.update(schema.reviewDrafts).set({ updatedAt: new Date(Date.now() - 60_000) });
  process.env.OPERATOR_PRIVATE_KEY = "0x" + "11".repeat(32); // on-chain path on; IPFS is unreachable, so listing fails
  try {
    const res = await verificationsRoute.POST(req("/api/verifications", { method: "POST", cookie: a.cookie, body: { submissionId: s.id, decision: "approve", proofLevel: "P1", approval: await signApproval(a.account, s, { proofLevel: "P1" }) } }));
    assert.equal(res.status, 502);
  } finally {
    delete process.env.OPERATOR_PRIVATE_KEY;
  }
  assert.deepEqual((await json(await getDraft(s.id, a.cookie))).draft, DRAFT);
});

test("cabinet styles: a list's phone layout comes before its wide-screen grid, so the table applies from 1024 px", () => {
  const css = src("app/verify/verify.css");
  for (const cls of ["vf-l", "vf-t", "vf-q", "vf-d"]) {
    const wide = css.search(new RegExp(`@media \\(min-width: 1024px\\)[^@]*\\n  \\.${cls} \\{`));
    const base = [...css.matchAll(new RegExp(`^\\.${cls} \\{`, "gm"))].map((m) => m.index ?? 0);
    assert.ok(wide > 0, `${cls} has a wide-screen rule`);
    for (const b of base) assert.ok(b < wide, `${cls}: a base rule after the wide-screen rule would override it`);
  }
});
