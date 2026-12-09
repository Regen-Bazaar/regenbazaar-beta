// Invitation, acceptance and activation (partner programme step 5). Real route handlers on an in-memory Postgres
// (PGlite); the chain is replaced by a made-up Safe.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";
// The approval route looks at the partner only when it would write on-chain; the refusal comes before any write.
process.env.OPERATOR_PRIVATE_KEY = `0x${"11".repeat(32)}`;

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { signApproval, signTeamAction } = await import("./sign-approval");
const verificationsRoute = await import("../src/app/api/verifications/route");
const { issueNonce } = await import("../src/lib/validator-auth");
const { createCreatorSession } = await import("../src/lib/creator-auth");
const { acceptStatement, walletStatement, termsText, termsHash } = await import("../src/lib/partner-terms");
const { fingerprint } = await import("../src/lib/partner-invites");
const { probe } = await import("../src/lib/partner-safe");
const { publicPartners } = await import("../src/lib/partners");
const signInRoute = await import("../src/app/api/auth/sign-in/route");
const inviteRoute = await import("../src/app/api/partners/invite/route");
const linkRoute = await import("../src/app/api/partners/[id]/invite/route");
const activationRoute = await import("../src/app/api/partners/[id]/activation/route");
const pauseRoute = await import("../src/app/api/partners/[id]/route");
const joinRoute = await import("../src/app/api/partner/join/route");
const safeRoute = await import("../src/app/api/partner/join/safe/route");
const acceptRoute = await import("../src/app/api/partner/join/accept/route");
const cabinetRoute = await import("../src/app/api/partner/[id]/route");

const db = await getDb();
type Account = ReturnType<typeof privateKeyToAccount>;
const fresh = () => privateKeyToAccount(generatePrivateKey());
const lc = (a: string) => a.toLowerCase();

// A made-up Safe: which networks it exists on, and who owns it.
const SAFE = "0x00000000000000000000000000000000005afe01";
let safeOn: number[] = [];
let safeOwners: string[] = [];
let silent: number | null = null;
probe.current = {
  hasCode: async (net, address) => {
    if (silent === net.chain.id) throw new Error("no answer");
    return lc(address) === SAFE && safeOn.includes(net.chain.id);
  },
  owners: async () => safeOwners,
};
const EVERY = [421614, 46630, 11142220];

let ip = 0;
function req(url: string, o: { method?: string; cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.15.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(async () => {
  for (const t of ["action_log", "validator_sessions", "creator_sessions", "auth_nonces", "partner_members", "partner_invites", "listings", "impact_submissions", "organizations", "partners"]) {
    await db.execute(sql.raw(`delete from ${t}`));
  }
  await db.execute(sql`delete from users`);
  safeOn = [...EVERY];
  safeOwners = [];
  silent = null;
});

async function siwe(account: Account, statement: string) {
  const now = new Date();
  const message = createSiweMessage({ address: account.address, chainId: 421614, domain: HOST, nonce: await issueNonce(), uri: ORIGIN, version: "1", statement, issuedAt: now, expirationTime: new Date(now.getTime() + 300_000) });
  return { message, signature: await account.signMessage({ message }) };
}

async function staff(role: "validator" | "admin") {
  const account = fresh();
  await db.insert(schema.users).values({ walletAddress: lc(account.address), displayName: role, role });
  const res = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: await siwe(account, "Sign in to Regen Bazaar as validator") }));
  return { account, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}
type Staff = Awaited<ReturnType<typeof staff>>;

async function person() {
  const account = fresh();
  return { account, wallet: lc(account.address), cookie: `rb_creator=${await createCreatorSession(db, account.address)}` };
}
type Person = Awaited<ReturnType<typeof person>>;

const NEW = { name: "Bike Bus Da Nang", kind: "introducing" as const, feeBps: 250, slug: "bike-bus-da-nang", public: false };

async function invite(adm: Staff, o: Partial<typeof NEW> = {}) {
  const fields = { ...NEW, ...o };
  const signed = await signTeamAction(adm.account, { action: "partner_invite", ...fields });
  const res = await inviteRoute.POST(req("/api/partners/invite", { method: "POST", cookie: adm.cookie, body: { ...fields, signed } }));
  const body = (await res.json()) as { partnerId: string; link: { token: string; expiresAt: string }; error?: string };
  assert.equal(res.status, 201, body.error);
  return { id: body.partnerId, t: body.link.token };
}

const record = async (id: string) => (await db.select().from(schema.partners).where(eq(schema.partners.id, id)))[0];

/** What the join page sends: the terms signed by the person's wallet, and the payout wallet's proof when needed. */
async function acceptBody(who: Person, inv: { id: string; t: string }, o: { kind?: "same" | "other" | "safe"; payout?: Account | string; signShare?: number; signWallet?: string; statement?: string; proofBy?: Account } = {}) {
  const kind = o.kind ?? "same";
  const other = typeof o.payout === "object" ? o.payout : undefined;
  const payoutAddress = kind === "same" ? who.wallet : typeof o.payout === "string" ? o.payout : lc(other!.address);
  const statement = o.statement ?? acceptStatement({ partnerId: inv.id, feeBps: o.signShare ?? 250, payoutWallet: o.signWallet ?? payoutAddress });
  const signer = o.proofBy ?? other;
  return {
    t: inv.t,
    name: "Linh Tran",
    walletKind: kind,
    payoutAddress,
    signed: await siwe(who.account, statement),
    walletProof: kind === "other" && signer ? await siwe(signer, walletStatement(inv.id)) : undefined,
  };
}
const accept = async (who: Person, body: unknown) => {
  const res = await acceptRoute.POST(req("/api/partner/join/accept", { method: "POST", cookie: who.cookie, body }));
  return { status: res.status, body: (await res.json()) as { error?: string } };
};
const open = async (t: string, cookie?: string) => (await joinRoute.POST(req("/api/partner/join", { method: "POST", cookie, body: { t } }))).json() as Promise<Record<string, any>>;

async function activate(adm: Staff, id: string, o: { public?: boolean; slug?: string; signed?: unknown } = {}) {
  const seen = (await (await activationRoute.GET(req(`/api/partners/${id}/activation`, { cookie: adm.cookie }), params(id))).json()) as { payoutAddress: string; feeBps: number; acceptance: string; slug: string; public: boolean };
  const fields = { slug: o.slug ?? seen.slug, public: o.public ?? seen.public };
  const signed = o.signed !== undefined ? o.signed : await signTeamAction(adm.account, { action: "partner_activate", partnerId: id, payoutAddress: seen.payoutAddress, feeBps: seen.feeBps, acceptance: seen.acceptance, ...fields });
  const res = await activationRoute.POST(req(`/api/partners/${id}/activation`, { method: "POST", cookie: adm.cookie, body: { ...fields, signed } }), params(id));
  return { status: res.status, body: (await res.json()) as { error?: string } };
}

test("an invitation needs an admin's signature; only the fingerprint of the link is stored", async () => {
  const adm = await staff("admin");
  const val = await staff("validator");
  const send = (cookie: string, signed?: unknown) => inviteRoute.POST(req("/api/partners/invite", { method: "POST", cookie, body: { ...NEW, signed } }));
  assert.equal((await send(val.cookie)).status, 403);
  assert.equal((await send(adm.cookie)).status, 401);
  assert.equal((await send(adm.cookie, await signTeamAction(adm.account, { action: "partner_invite", ...NEW, feeBps: 500 }))).status, 401, "signed another share");
  assert.equal((await db.select().from(schema.partners)).length, 0);

  const inv = await invite(adm);
  const row = await record(inv.id);
  assert.deepEqual([row.status, row.active, row.public, row.feeBps, row.slug], ["invited", false, false, 250, NEW.slug]);
  const [stored] = await db.select().from(schema.partnerInvites);
  assert.equal(stored.tokenHash, fingerprint(inv.t));
  assert.ok(!JSON.stringify(await db.select().from(schema.partnerInvites)).includes(inv.t), "the link itself is nowhere");
  assert.ok(!JSON.stringify(await db.select().from(schema.actionLog)).includes(inv.t), "nor in the log");
  assert.equal(Math.round((stored.expiresAt.getTime() - stored.createdAt.getTime()) / 86_400_000), 14);
});

test("a link works once", async () => {
  const adm = await staff("admin");
  const inv = await invite(adm);
  const who = await person();
  assert.equal((await open(inv.t)).state, "open");
  assert.equal((await accept(who, await acceptBody(who, inv))).status, 200);
  assert.equal((await open(inv.t, who.cookie)).state, "used");
  const second = await person();
  assert.equal((await accept(second, await acceptBody(second, inv))).status, 410);
  assert.equal((await db.select().from(schema.partnerMembers)).length, 1);
});

test("a link stops after 14 days, and an earlier link stops when a new one is made", async () => {
  const adm = await staff("admin");
  const inv = await invite(adm);
  const who = await person();
  const signed = await signTeamAction(adm.account, { action: "partner_invite_link", partnerId: inv.id });
  const res = await linkRoute.POST(req(`/api/partners/${inv.id}/invite`, { method: "POST", cookie: adm.cookie, body: { signed } }), params(inv.id));
  assert.equal(res.status, 201);
  const next = ((await res.json()) as { link: { token: string } }).link.token;
  assert.equal((await open(inv.t)).state, "replaced");
  assert.equal((await accept(who, await acceptBody(who, inv))).status, 410);

  await db.update(schema.partnerInvites).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.partnerInvites.tokenHash, fingerprint(next)));
  assert.equal((await open(next)).state, "expired");
  assert.equal((await accept(who, await acceptBody(who, { id: inv.id, t: next }))).status, 410);
});

test("an acceptance with a changed share, wallet or terms text is refused", async () => {
  const adm = await staff("admin");
  const inv = await invite(adm);
  const who = await person();
  const refused = async (body: unknown, why: string) => assert.equal((await accept(who, body)).status, 401, why);
  await refused(await acceptBody(who, inv, { signShare: 1000 }), "another share");
  await refused(await acceptBody(who, inv, { signWallet: lc(fresh().address) }), "another wallet than the one sent");
  const other = acceptStatement({ partnerId: inv.id, feeBps: 250, payoutWallet: who.wallet }).replace(termsHash(250), `0x${"0".repeat(64)}`);
  await refused(await acceptBody(who, inv, { statement: other }), "another terms text");
  const stranger = await person();
  await refused(await acceptBody(stranger, inv), "signed by a wallet that is not the signed-in one");
  assert.equal((await record(inv.id)).status, "invited");
  assert.equal((await open(inv.t)).state, "open", "a refused attempt does not spend the link");
  assert.notEqual(termsHash(250), termsHash(500));
  assert.ok(termsText(250).includes("95%") && termsText(250).includes("92.5%"));
});

test("another ordinary wallet must sign for itself", async () => {
  const adm = await staff("admin");
  const inv = await invite(adm);
  const who = await person();
  const treasury = fresh();
  assert.equal((await accept(who, await acceptBody(who, inv, { kind: "other", payout: lc(treasury.address) }))).status, 401, "no proof");
  assert.equal((await accept(who, await acceptBody(who, inv, { kind: "other", payout: treasury, proofBy: fresh() }))).status, 401, "another wallet's proof");
  assert.equal((await accept(who, await acceptBody(who, inv, { kind: "other", payout: treasury }))).status, 200);
  const row = await record(inv.id);
  assert.deepEqual([row.status, row.active, row.payoutAddress, row.accepted?.walletKind], ["accepted", false, lc(treasury.address), "other"]);
});

test("a Safe is taken only with code on every sale network and the signer among its owners", async () => {
  const adm = await staff("admin");
  const inv = await invite(adm);
  const who = await person();
  const check = async () => (await (await safeRoute.POST(req("/api/partner/join/safe", { method: "POST", cookie: who.cookie, body: { t: inv.t, address: SAFE } }))).json()) as { ok: boolean; again?: boolean; error?: string };
  const tryAccept = async () => accept(who, await acceptBody(who, inv, { kind: "safe", payout: SAFE }));

  safeOwners = [who.wallet];
  safeOn = [421614, 46630]; // no code on Celo Sepolia
  assert.equal((await check()).ok, false);
  const noCode = await tryAccept();
  assert.equal(noCode.status, 422);
  assert.match(noCode.body.error!, /no shared wallet \(Safe\).*Celo Sepolia/);

  safeOn = [...EVERY];
  safeOwners = [lc(fresh().address)];
  assert.match((await tryAccept()).body.error!, /is not one of its owners/);

  safeOwners = [who.account.address];
  silent = 46630;
  assert.equal((await check()).again, true);
  assert.equal((await tryAccept()).status, 503, "a silent network is never an acceptance");
  assert.equal((await record(inv.id)).status, "invited");

  silent = null;
  assert.equal((await check()).ok, true);
  assert.equal((await tryAccept()).status, 200);
  assert.equal((await record(inv.id)).accepted?.walletKind, "safe");
});

test("an invited or accepted partner cannot be attached, paused into life, or shown in public", async () => {
  const adm = await staff("admin");
  const inv = await invite(adm, { public: true });
  const resume = async () => {
    const signed = await signTeamAction(adm.account, { action: "partner_resume", partnerId: inv.id });
    return (await pauseRoute.PATCH(req(`/api/partners/${inv.id}`, { method: "PATCH", cookie: adm.cookie, body: { move: "resume", signed } }), params(inv.id))).status;
  };
  const val = await staff("validator");
  const [org] = await db.insert(schema.organizations).values({ walletAddress: lc(fresh().address), name: "Org", slug: "org-attach" }).returning();
  const [impact] = await db.insert(schema.impactSubmissions).values({ orgId: org.id, title: "T", description: "d", status: "pending_verification", proofLevel: "P2", chainId: 421614 }).returning();
  const attach = async () => {
    const approval = await signApproval(val.account, impact, { partnerId: inv.id });
    const res = await verificationsRoute.POST(req("/api/verifications", { method: "POST", cookie: val.cookie, body: { submissionId: impact.id, decision: "approve", partnerId: inv.id, approval } }));
    return { status: res.status, error: ((await res.json()) as { error?: string }).error };
  };
  const NOT_ACTIVE = { status: 422, error: "partner not found or not active" };
  assert.deepEqual(await attach(), NOT_ACTIVE);
  assert.equal((await publicPartners(db)).length, 0);
  assert.equal(await resume(), 409);
  const who = await person();
  await accept(who, await acceptBody(who, inv));
  assert.deepEqual(await attach(), NOT_ACTIVE);
  // The status alone refuses it, whatever the old switch says.
  await db.update(schema.partners).set({ active: true }).where(eq(schema.partners.id, inv.id));
  assert.deepEqual(await attach(), NOT_ACTIVE);
  await db.update(schema.partners).set({ active: false }).where(eq(schema.partners.id, inv.id));
  assert.equal((await publicPartners(db)).length, 0);
  assert.equal(await resume(), 409);
  const waiting = await cabinetRoute.GET(req(`/api/partner/${inv.id}`, { cookie: who.cookie }), params(inv.id));
  assert.equal(((await waiting.json()) as { partner: { state: string } }).partner.state, "waiting");

  assert.equal((await activate(adm, inv.id)).status, 200);
  const activated = await record(inv.id);
  assert.deepEqual([activated.status, activated.active], ["active", true]);
  assert.deepEqual((await publicPartners(db)).map((p) => p.slug), [NEW.slug]);
});

test("activation needs the admin's signature, and the log line keeps both signatures", async () => {
  const adm = await staff("admin");
  const val = await staff("validator");
  const inv = await invite(adm);
  const who = await person();
  await accept(who, await acceptBody(who, inv));
  assert.equal((await activationRoute.GET(req(`/api/partners/${inv.id}/activation`, { cookie: val.cookie }), params(inv.id))).status, 403);
  assert.equal((await activate(adm, inv.id, { signed: null })).status, 401);
  assert.equal((await record(inv.id)).status, "accepted");
  assert.equal((await activate(adm, inv.id)).status, 200);
  const lines = await db.select().from(schema.actionLog);
  const line = lines.find((l) => l.action === "partner_activate")!;
  assert.equal((line.signed as { wallet: string }).wallet, lc(adm.account.address));
  assert.equal((line.after as { partnerSignature: { wallet: string } }).partnerSignature.wallet, who.wallet);
  assert.deepEqual(lines.map((l) => l.action).filter((x) => x.startsWith("partner_")).sort(), ["partner_accept", "partner_activate", "partner_invite"]);
});

test("a test partner never becomes public", async () => {
  const adm = await staff("admin");
  const inv = await invite(adm, { public: false });
  const who = await person();
  await accept(who, await acceptBody(who, inv));
  assert.equal((await activate(adm, inv.id)).status, 200);
  assert.equal((await record(inv.id)).public, false);
  assert.equal((await publicPartners(db)).length, 0);
  // Nothing changes it afterwards: activation runs once, and a new link or a pause leaves the choice alone.
  const again = await activationRoute.POST(req(`/api/partners/${inv.id}/activation`, { method: "POST", cookie: adm.cookie, body: { slug: NEW.slug, public: true } }), params(inv.id));
  assert.equal(again.status, 409);
  assert.equal((await record(inv.id)).public, false);
});

test("a working partner: the wallet on its record signs too, cannot be changed, and nothing else changes", async () => {
  const adm = await staff("admin");
  const treasury = fresh();
  const [p] = await db.insert(schema.partners).values({ name: "DeCleanup like", payoutAddress: treasury.address, feeBps: 250, slug: "dc-like", public: false }).returning();
  const signed = await signTeamAction(adm.account, { action: "partner_invite_link", partnerId: p.id });
  const res = await linkRoute.POST(req(`/api/partners/${p.id}/invite`, { method: "POST", cookie: adm.cookie, body: { signed } }), params(p.id));
  const t = ((await res.json()) as { link: { token: string } }).link.token;
  const who = await person();
  const seen = await open(t, who.cookie);
  assert.equal(seen.partner.existing, true);
  assert.equal(lc(seen.recordWallet.address), lc(treasury.address));

  const inv = { id: p.id, t };
  const mine = await acceptBody(who, inv, { kind: "same" });
  assert.equal((await accept(who, mine)).status, 401, "cannot name its own wallet instead");
  const noProof = await acceptBody(who, inv, { kind: "other", payout: lc(treasury.address) });
  assert.equal((await accept(who, noProof)).status, 401, "the record's wallet has not signed");
  assert.equal((await accept(who, await acceptBody(who, inv, { kind: "other", payout: treasury }))).status, 200);
  const row = await record(p.id);
  assert.deepEqual([row.status, row.active, row.payoutAddress, row.feeBps], ["active", true, treasury.address, 250]);
  assert.equal(row.accepted?.wallet, who.wallet);
  assert.equal((await activationRoute.GET(req(`/api/partners/${p.id}/activation`, { cookie: adm.cookie }), params(p.id))).status, 404, "no second activation");
  const [member] = await db.select().from(schema.partnerMembers);
  assert.deepEqual([member.wallet, member.role], [who.wallet, "owner"]);
});

test("a new link for a partner that signed but waits starts over", async () => {
  const adm = await staff("admin");
  const inv = await invite(adm);
  const who = await person();
  await accept(who, await acceptBody(who, inv));
  const signed = await signTeamAction(adm.account, { action: "partner_invite_link", partnerId: inv.id });
  assert.equal((await linkRoute.POST(req(`/api/partners/${inv.id}/invite`, { method: "POST", cookie: adm.cookie, body: { signed } }), params(inv.id))).status, 201);
  const row = await record(inv.id);
  assert.deepEqual([row.status, row.accepted], ["invited", null]);
  assert.equal((await cabinetRoute.GET(req(`/api/partner/${inv.id}`, { cookie: who.cookie }), params(inv.id))).status, 404);
});

test("the terms and the signed statement name the share once; the statement has no % sign", () => {
  assert.ok(termsText(250).includes("2.5% of each sale"));
  assert.ok(!termsText(250).includes("%%"));
  const s = acceptStatement({ partnerId: "00000000-0000-0000-0000-000000000001", feeBps: 250, payoutWallet: SAFE });
  assert.ok(s.includes("Share 2.5 percent (250 basis points)") && !s.includes("%"), s);
});

test("a working partner's record wallet: a Safe on any sale network is never read as an ordinary wallet", async () => {
  const adm = await staff("admin");
  const [p] = await db.insert(schema.partners).values({ name: "Safe partner", payoutAddress: SAFE, feeBps: 250, slug: "safe-partner", public: false }).returning();
  const signed = await signTeamAction(adm.account, { action: "partner_invite_link", partnerId: p.id });
  const res = await linkRoute.POST(req(`/api/partners/${p.id}/invite`, { method: "POST", cookie: adm.cookie, body: { signed } }), params(p.id));
  const t = ((await res.json()) as { link: { token: string } }).link.token;
  const who = await person();
  safeOwners = [who.wallet];

  silent = EVERY[0];
  safeOn = [];
  assert.match((await open(t, who.cookie)).recordWallet.refusal, /did not answer/);
  assert.equal((await accept(who, await acceptBody(who, { id: p.id, t }, { kind: "safe", payout: SAFE }))).status, 503);

  silent = 0;
  safeOn = [EVERY[1]];
  const seen = await open(t, who.cookie);
  assert.equal(seen.recordWallet.safe, true);
  assert.match(seen.recordWallet.refusal, /not a shared wallet/);

  safeOn = [...EVERY];
  assert.equal((await open(t, who.cookie)).recordWallet.refusal, null);
});

test("the record wallet the person signed in with needs no contract check", async () => {
  const adm = await staff("admin");
  const who = await person();
  const [p] = await db.insert(schema.partners).values({ name: "Own wallet", payoutAddress: who.account.address, feeBps: 250, slug: "own-wallet", public: false }).returning();
  const signed = await signTeamAction(adm.account, { action: "partner_invite_link", partnerId: p.id });
  const res = await linkRoute.POST(req(`/api/partners/${p.id}/invite`, { method: "POST", cookie: adm.cookie, body: { signed } }), params(p.id));
  const t = ((await res.json()) as { link: { token: string } }).link.token;
  silent = EVERY[0];
  assert.deepEqual((await open(t, who.cookie)).recordWallet, { address: who.account.address, safe: false, refusal: null });
});
