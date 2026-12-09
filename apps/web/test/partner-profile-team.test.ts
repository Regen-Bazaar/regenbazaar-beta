// Profile editing with an admin's reading, and the team managed by owners (partner programme step 10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;
delete process.env.VALIDATOR_AUTH;
process.env.ADMIN_TOKEN = "shared-code-for-tests-0123456789";

const ORIGIN = "https://app.regenbazaar.com";
const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { issueNonce } = await import("../src/lib/validator-auth");
const { createCreatorSession } = await import("../src/lib/creator-auth");
const { teamChangeText } = await import("../src/lib/partner-team-text");
const { loadCabinet } = await import("../src/lib/partner-cabinet");
const profileRoute = await import("../src/app/api/partner/[id]/profile/route");
const teamRoute = await import("../src/app/api/partner/[id]/team/route");
const adminProfile = await import("../src/app/api/partners/[id]/profile/route");

const db = await getDb();
const fresh = () => privateKeyToAccount(generatePrivateKey());
const lc = (a: string) => a.toLowerCase();
let ip = 0;
function req(url: string, o: { cookie?: string; body?: unknown; admin?: boolean } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.19.${Math.floor(++ip / 250) % 250}.${ip % 250}`, origin: ORIGIN, "content-type": "application/json" };
  if (o.cookie) headers.cookie = o.cookie;
  if (o.admin) headers["x-admin-token"] = process.env.ADMIN_TOKEN!;
  return new Request(`${ORIGIN}${url}`, { method: "POST", headers, body: JSON.stringify(o.body ?? {}) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

let n = 0;
async function partner() {
  n += 1;
  const [p] = await db.insert(schema.partners).values({ name: `Team network ${n}`, slug: `team-${n}`, payoutAddress: lc(fresh().address), feeBps: 250, public: true, description: "The old text of the page, long enough.", countries: ["Vietnam"] }).returning();
  return p;
}
async function person(partnerId: string, role: "owner" | "member", name: string) {
  const account = fresh();
  await db.insert(schema.partnerMembers).values({ partnerId, wallet: lc(account.address), role, name });
  return { account, wallet: lc(account.address), cookie: `rb_creator=${await createCreatorSession(db, account.address)}` };
}
type Person = Awaited<ReturnType<typeof person>>;
const row = async (id: string) => (await db.select().from(schema.partners).where(eq(schema.partners.id, id)))[0];
const logs = async (action: string, id: string) => (await db.select().from(schema.actionLog)).filter((l) => l.action === action && l.objectId === id).length;

const PAGE = { action: "save", description: "Forty-two local groups that teach village children to swim.", checksText: "We confirm that the teacher is a member.", website: "https://ccswim.example.org", countries: "Vietnam, Thailand" };
const save = (p: { id: string }, who: Person, body: Record<string, unknown> = PAGE) => profileRoute.POST(req(`/api/partner/${p.id}/profile`, { cookie: who.cookie, body }), params(p.id));
const decide = (p: { id: string }, body: Record<string, unknown>) => adminProfile.POST(req(`/api/partners/${p.id}/profile`, { admin: true, body }), params(p.id));

test("an owner sends the page for reading: the public text stays until an admin approves", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const mem = await person(p.id, "member", "Hanh Le");
  assert.equal((await save(p, mem)).status, 403);
  assert.equal((await save(p, lan, { ...PAGE, website: "http://not-secure.example" })).status, 422);
  assert.equal((await save(p, lan, { ...PAGE, description: "too short" })).status, 422);
  assert.equal((await save(p, lan)).status, 200);
  let r = await row(p.id);
  assert.equal(r.description, p.description); // still the old text
  assert.equal(r.pendingProfile?.description, PAGE.description);
  assert.deepEqual(r.pendingProfile?.countries, ["Vietnam", "Thailand"]);
  assert.equal((await save(p, lan)).status, 409); // one waiting at a time
  assert.equal((await logs("partner_profile_update", p.id)), 1);
  const cab = await loadCabinet(db, p.id);
  assert.equal(cab?.profile.pending?.sentBy, "Lan Pham");
  // taken back
  assert.equal((await save(p, lan, { action: "withdraw" })).status, 200);
  r = await row(p.id);
  assert.equal(r.pendingProfile, null);
});

test("an admin refuses with a reason, the owner edits and sends again, the admin approves: the page changes", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  assert.equal((await save(p, lan)).status, 200);
  assert.equal((await decide(p, { decision: "refuse", reason: "" })).status, 422);
  assert.equal((await decide(p, { decision: "refuse", reason: "Please leave out the word certified." })).status, 200);
  const cab = await loadCabinet(db, p.id);
  assert.equal(cab?.profile.pending?.refused?.reason, "Please leave out the word certified.");
  assert.equal((await decide(p, { decision: "approve" })).status, 409); // a refused edit is not waiting
  assert.equal((await save(p, lan, { ...PAGE, description: "We teach village children to swim, in forty groups." })).status, 200);
  assert.equal((await decide(p, { decision: "approve" })).status, 200);
  const r = await row(p.id);
  assert.equal(r.description, "We teach village children to swim, in forty groups.");
  assert.deepEqual([r.website, r.checksText, r.pendingProfile], ["https://ccswim.example.org/", PAGE.checksText, null]);
  assert.equal(await logs("partner_profile_approve", p.id), 1);
  assert.equal(await logs("partner_profile_refuse", p.id), 1);
  assert.equal((await decide(p, { decision: "approve" })).status, 409);
});

async function change(p: { id: string; name: string }, who: Person, c: Record<string, unknown>, o: { signer?: ReturnType<typeof fresh>; nonce?: string } = {}) {
  const nonce = o.nonce ?? (await issueNonce());
  const text = teamChangeText({ change: c as never, partner: p.name, partnerId: p.id, nonce });
  const signature = await (o.signer ?? who.account).signMessage({ message: text });
  return teamRoute.POST(req(`/api/partner/${p.id}/team`, { cookie: who.cookie, body: { ...c, nonce, signature } }), params(p.id));
}

test("an owner adds and removes members, signed; an owner is removed only by an admin; refusals", async () => {
  const p = await partner();
  const lan = await person(p.id, "owner", "Lan Pham");
  const duc = await person(p.id, "member", "Duc Vo");
  const hanh = fresh();
  const add = { action: "add", wallet: lc(hanh.address), name: "Hanh Le", role: "member" };
  assert.equal((await change(p, duc, add)).status, 403); // a member cannot
  assert.equal((await change(p, lan, add, { signer: fresh() })).status, 401); // signed by another wallet
  const spent = await issueNonce();
  assert.equal((await change(p, lan, add, { nonce: spent })).status, 200);
  assert.equal((await change(p, lan, add, { nonce: spent })).status, 409); // already in the team
  assert.equal((await change(p, lan, { action: "add", wallet: lc(fresh().address), name: "Reused", role: "member" }, { nonce: spent })).status, 401); // nonce spent once
  const team = (await loadCabinet(db, p.id))!.members;
  assert.deepEqual(team.map((m) => m.name).sort(), ["Duc Vo", "Hanh Le", "Lan Pham"]);
  assert.equal((await change(p, lan, { action: "remove", wallet: lan.wallet, name: "Lan Pham" })).status, 403); // the last owner stays
  assert.equal((await change(p, lan, { action: "remove", wallet: duc.wallet, name: "Duc Vo" })).status, 200);
  const gone = await db.select().from(schema.partnerMembers).where(eq(schema.partnerMembers.wallet, duc.wallet));
  assert.ok(gone[0].removedAt);
  assert.equal(await logs("partner_member_add", p.id), 1);
  assert.equal(await logs("partner_member_remove", p.id), 1);
  // an owner added by an owner can be removed only by an admin
  const second = fresh();
  assert.equal((await change(p, lan, { action: "add", wallet: lc(second.address), name: "Second", role: "owner" })).status, 200);
  assert.equal((await change(p, lan, { action: "remove", wallet: lc(second.address), name: "Second" })).status, 403);
  // a stranger sees nothing
  const other = await person((await partner()).id, "owner", "Other");
  assert.equal((await change(p, other, add)).status, 404);
});
