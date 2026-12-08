// The application to become a partner and its queue (partner programme step 7). Real route handlers on an in-memory
// Postgres (PGlite).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.OPENROUTER_API_KEY;

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { signTeamAction } = await import("./sign-approval");
const { issueNonce } = await import("../src/lib/validator-auth");
const { createCreatorSession } = await import("../src/lib/creator-auth");
const { applicantState, sendApplication } = await import("../src/lib/partner-applications");
const { checkApplication } = await import("../src/lib/partner-application-form");
const signInRoute = await import("../src/app/api/auth/sign-in/route");
const applyRoute = await import("../src/app/api/partner/apply/route");
const queueRoute = await import("../src/app/api/partners/applications/route");
const oneRoute = await import("../src/app/api/partners/applications/[id]/route");
const inviteRoute = await import("../src/app/api/partners/invite/route");

const db = await getDb();
type Account = ReturnType<typeof privateKeyToAccount>;
const fresh = () => privateKeyToAccount(generatePrivateKey());
const lc = (a: string) => a.toLowerCase();

let ip = 0;
const nextIp = () => `10.17.${Math.floor(++ip / 250) % 250}.${ip % 250}`;
function req(url: string, o: { method?: string; cookie?: string; body?: unknown; ip?: string; origin?: string } = {}) {
  const headers: Record<string, string> = { "x-real-ip": o.ip ?? nextIp() };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if ((o.method ?? "GET") !== "GET") headers.origin = o.origin ?? ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const GOOD = {
  name: "Bike Bus Da Nang",
  website: "bikebus.example.org",
  contact: "linh@bikebus.example.org",
  domains: ["health", "environment", "gambling"],
  whoDoes: "Parents from six schools ride with the children in groups.",
  countries: "Vietnam",
  volume: "about 120 rides",
  recordUrl: "https://bikebus.example.org/rides",
  recordCheck: "A coordinator at each school confirms the ride.",
};

beforeEach(async () => {
  for (const t of ["action_log", "validator_sessions", "creator_sessions", "auth_nonces", "partner_applications", "partner_members", "partner_invites", "partners"]) {
    await db.execute(sql.raw(`delete from ${t}`));
  }
  await db.execute(sql`delete from users`);
});

async function staff(role: "validator" | "admin") {
  const account = fresh();
  await db.insert(schema.users).values({ walletAddress: lc(account.address), displayName: role, role });
  const now = new Date();
  const message = createSiweMessage({ address: account.address, chainId: 421614, domain: HOST, nonce: await issueNonce(), uri: ORIGIN, version: "1", statement: "Sign in to Regen Bazaar as validator", issuedAt: now, expirationTime: new Date(now.getTime() + 300_000) });
  const res = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: { message, signature: await account.signMessage({ message }) } }));
  return { account, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}
type Staff = Awaited<ReturnType<typeof staff>>;

async function person() {
  const account = fresh();
  return { account, wallet: lc(account.address), cookie: `rb_creator=${await createCreatorSession(db, account.address)}` };
}
type Person = Awaited<ReturnType<typeof person>>;

const send = async (who: Person | null, body: unknown = GOOD, o: { ip?: string; origin?: string } = {}) => {
  const res = await applyRoute.POST(req("/api/partner/apply", { method: "POST", cookie: who?.cookie, body, ...o }));
  return { status: res.status, body: (await res.json()) as { code?: string; error?: string; errors?: Record<string, string> } };
};
const mine = async (who: Person) => (await (await applyRoute.GET(req("/api/partner/apply", { cookie: who.cookie }))).json()) as Awaited<ReturnType<typeof applicantState>>;
const rows = () => db.select().from(schema.partnerApplications);
const queue = async (cookie?: string) => queueRoute.GET(req("/api/partners/applications", { cookie }));
const act = async (cookie: string | undefined, id: string, body: unknown) => oneRoute.POST(req(`/api/partners/applications/${id}`, { method: "POST", cookie, body }), params(id));

async function invite(adm: Staff, applicationId: string, slug = "bike-bus-da-nang") {
  const fields = { name: GOOD.name, kind: "introducing" as const, feeBps: 250, slug, public: false };
  const signed = await signTeamAction(adm.account, { action: "partner_invite", ...fields });
  const res = await inviteRoute.POST(req("/api/partners/invite", { method: "POST", cookie: adm.cookie, body: { ...fields, applicationId, signed } }));
  return { status: res.status, body: (await res.json()) as { partnerId?: string; error?: string } };
}

test("no application without sign-in, and none from another site", async () => {
  assert.equal((await send(null)).status, 401);
  assert.equal((await send(await person(), GOOD, { origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await applyRoute.GET(req("/api/partner/apply"))).status, 401);
  assert.equal((await rows()).length, 0);
});

test("fields are checked; a good one is kept as sent and creates no partner record", async () => {
  const who = await person();
  const bad = await send(who, { ...GOOD, name: "", website: "reefkeep", contact: "call me", domains: [], recordCheck: "" });
  assert.equal(bad.status, 422);
  assert.deepEqual(Object.keys(bad.body.errors ?? {}).sort(), ["contact", "domains", "name", "recordCheck", "website"]);
  assert.equal((await rows()).length, 0);
  assert.ok(checkApplication({ ...GOOD, website: "javascript:alert(1)" }).errors.website, "only web addresses");

  assert.equal((await send(who)).status, 201);
  const [r] = await rows();
  assert.deepEqual([r.wallet, r.status, r.website, r.domains], [who.wallet, "new", "https://bikebus.example.org/", ["environment", "health"]]);
  assert.equal((await db.select().from(schema.partners)).length, 0, "an application creates no partner record");
  const state = await mine(who);
  assert.deepEqual([state.application?.status, state.application?.open, state.member], ["new", true, null]);
  assert.equal((await mine(await person())).application, null, "nobody else reads it");
});

test("one open application per wallet; a member of a partner's team is told so", async () => {
  const who = await person();
  assert.equal((await send(who)).status, 201);
  const second = await send(who);
  assert.deepEqual([second.status, second.body.code], [409, "open"]);

  const member = await person();
  const [p] = await db.insert(schema.partners).values({ name: "Reefkeep", slug: "reefkeep", payoutAddress: lc(fresh().address), feeBps: 250 }).returning();
  await db.insert(schema.partnerMembers).values({ partnerId: p.id, wallet: member.wallet, name: "Made", role: "owner", addedBy: member.wallet });
  const refused = await send(member);
  assert.deepEqual([refused.status, refused.body.code], [409, "member"]);
  assert.match(refused.body.error ?? "", /Reefkeep/);
  assert.equal((await mine(member)).member?.name, "Reefkeep");
  assert.equal((await rows()).length, 1);
});

test("the content check can refuse it, and the contact is not sent to the check", async () => {
  const who = await person();
  let seen = "";
  const r = await sendApplication(db, who.wallet, GOOD, async (text) => {
    seen = text;
    return false;
  });
  assert.deepEqual([r.status, r.body.code], [422, "content"]);
  assert.ok(seen.includes(GOOD.whoDoes) && !seen.includes(GOOD.contact));
  assert.equal((await rows()).length, 0);
});

test("the rate limit applies: five tries an hour from one address", async () => {
  const from = nextIp();
  const who = await person();
  for (let i = 0; i < 5; i++) assert.notEqual((await send(who, GOOD, { ip: from })).status, 429);
  const sixth = await send(await person(), GOOD, { ip: from });
  assert.deepEqual([sixth.status, sixth.body.code], [429, "rate"]);
});

test("only an admin reads applications and answers them; a declined applicant sees the reason", async () => {
  const adm = await staff("admin");
  const val = await staff("validator");
  const who = await person();
  await send(who);
  const [r] = await rows();

  assert.equal((await queue()).status, 401);
  assert.equal((await queue(who.cookie)).status, 401, "the applicant is not an admin");
  assert.equal((await queue(val.cookie)).status, 403);
  assert.equal((await act(val.cookie, r.id, { action: "decline", reason: "No reason from a validator" })).status, 403);
  const list = (await (await queue(adm.cookie)).json()) as { contact: string; status: string }[];
  assert.deepEqual([list.length, list[0].contact, list[0].status], [1, GOOD.contact, "new"]);

  assert.equal((await act(adm.cookie, r.id, { action: "read" })).status, 200);
  assert.deepEqual([(await rows())[0].status, (await rows())[0].decidedByName], ["in_review", "admin"]);
  assert.equal((await mine(who)).application?.decidedAt, null, "being read is not an answer");
  assert.equal((await act(adm.cookie, r.id, { action: "decline", reason: "short" })).status, 422);
  assert.equal((await act(adm.cookie, r.id, { action: "decline", reason: "We could not open your record." })).status, 200);
  assert.equal((await act(adm.cookie, r.id, { action: "decline", reason: "A second answer is refused." })).status, 409);

  const state = await mine(who);
  assert.deepEqual([state.application?.status, state.application?.reason, state.application?.open], ["declined", "We could not open your record.", false]);
  const log = await db.select().from(schema.actionLog).where(eq(schema.actionLog.action, "application_decide"));
  assert.equal(log.length, 1);
  assert.ok(!JSON.stringify(log).includes(GOOD.contact), "the contact is not copied to the log");
  assert.equal((await send(who)).status, 201, "they can change it and send again");
  assert.equal((await mine(who)).application?.status, "new");
});

test("inviting from an application answers it once, with the record the admin signed", async () => {
  const adm = await staff("admin");
  const who = await person();
  await send(who);
  const [r] = await rows();
  const made = await invite(adm, r.id);
  assert.equal(made.status, 201, made.body.error);
  const [after] = await rows();
  assert.deepEqual([after.status, after.partnerId], ["offered", made.body.partnerId]);
  const [p] = await db.select().from(schema.partners);
  assert.deepEqual([p.status, p.active, p.public], ["invited", false, false]);

  const state = await mine(who);
  assert.deepEqual([state.application?.status, state.application?.open], ["offered", true]);
  assert.ok(state.application?.linkUntil);
  assert.deepEqual((await send(who)).body.code, "open", "no second one while the invitation is in progress");

  await db.execute(sql`update partner_invites set expires_at = now() - interval '1 day'`);
  const late = await mine(who);
  assert.deepEqual([late.application?.open, late.application?.linkUntil], [false, null], "a link that ended holds nobody back");

  assert.equal((await invite(adm, r.id, "bike-bus-two")).status, 409, "already answered");
  assert.equal((await db.select().from(schema.partners)).length, 1);
  assert.equal((await act(adm.cookie, r.id, { action: "decline", reason: "Too late to decline this one." })).status, 409);
});
