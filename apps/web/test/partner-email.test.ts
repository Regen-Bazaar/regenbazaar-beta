// A team member's email address (notifications step b): given, confirmed by a link that works once for 24 hours, read only
// by its owner, never returned by an admin route, and mail goes only where the rules allow. Real handlers on PGlite; the
// mail transport is replaced by one that records what it was given (and by nodemailer's JSON transport for headers).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";
process.env.PUBLIC_SITE_URL = "https://app.regenbazaar.com";

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { issueNonce } = await import("../src/lib/validator-auth");
const { createCreatorSession } = await import("../src/lib/creator-auth");
const signInRoute = await import("../src/app/api/auth/sign-in/route");
const emailRoute = await import("../src/app/api/partner/email/route");
const confirmRoute = await import("../src/app/api/partner/email/confirm/route");
const partnersRoute = await import("../src/app/api/partners/route");
const { normalizeEmail, giveAddress, confirmAddress, ownEmail, confirmedWallets, removeAddress, dropAddressIfNoTeam } = await import("../src/lib/member-email");
const { sendMail, useTransportForTests } = await import("../src/lib/mail");

const db = await getDb();
const fresh = () => privateKeyToAccount(generatePrivateKey());
let ip = 0;
function req(url: string, o: { method?: string; cookie?: string; body?: unknown; origin?: string; host?: string } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.15.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if (o.host) headers.host = o.host;
  if ((o.method ?? "GET") !== "GET") headers.origin = o.origin ?? ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}

const sent: { to: string; subject: string; text: string; from: string }[] = [];
beforeEach(async () => {
  for (const t of ["action_log", "validator_sessions", "creator_sessions", "auth_nonces", "member_emails", "partner_members", "partners"]) await db.execute(sql.raw(`delete from ${t}`));
  await db.execute(sql`delete from users`);
  sent.length = 0;
  delete process.env.MAIL_TEST_ALLOWLIST;
  delete process.env.MAIL_SMTP_HOST;
  useTransportForTests({ sendMail: (async (o: never) => (sent.push(o), {})) as never });
});
afterEach(() => useTransportForTests(null));

async function team(isPublic = false) {
  const [p] = await db.insert(schema.partners).values({ name: "Partner A", payoutAddress: "0x" + "a".repeat(40), feeBps: 250, public: isPublic, slug: isPublic ? "partner-a" : null }).returning();
  const alice = fresh().address.toLowerCase();
  const bob = fresh().address.toLowerCase();
  await db.insert(schema.partnerMembers).values([
    { partnerId: p.id, wallet: alice, role: "owner", name: "Alice" },
    { partnerId: p.id, wallet: bob, role: "member", name: "Bob" },
  ]);
  return { p, alice, bob };
}
const cookieOf = async (wallet: string) => `rb_creator=${await createCreatorSession(db, wallet)}`;
const give = async (cookie: string, email: unknown) => emailRoute.POST(req("/api/partner/email", { method: "POST", cookie, body: { action: "give", email } }));
const tokenOf = (text: string) => /#t=([A-Za-z0-9_-]+)/.exec(text)![1];

test("addresses are validated: one plain ASCII address, nothing that could ride into a header", () => {
  assert.equal(normalizeEmail("  Name@Example.COM "), "name@example.com");
  assert.equal(normalizeEmail("a@example.com\r\n"), "a@example.com", "only trailing space is trimmed away; nothing inside survives");
  for (const bad of ["", "a@b", "no-at.example.com", "a@@b.com", "a b@example.com", "a@example.com\nBcc: x@y.com", "a@example.com,b@example.com", '"a b"@example.com', "<a@example.com>", "ünï@example.com", "a@exämple.com", "a..b@example.com", ".a@example.com", "a.@example.com", "a@-example.com", `${"x".repeat(65)}@example.com`, 5, null]) {
    assert.equal(normalizeEmail(bad), null, String(bad));
  }
});

test("an unconfirmed address gets nothing and is not an address of record; the link sent holds no address", async () => {
  process.env.MAIL_TEST_ALLOWLIST = "alice@example.com";
  const { alice } = await team();
  const res = await give(await cookieOf(alice), "alice@example.com");
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "alice@example.com");
  assert.match(sent[0]!.text, /^.*Someone, hopefully you/);
  assert.ok(sent[0]!.text.includes("Regen Bazaar never asks for a signature or a wallet address by mail."));
  const own = await ownEmail(db, alice);
  assert.equal(own.address, null);
  assert.equal(own.pending, "alice@example.com");
  assert.equal((await confirmedWallets(db, [alice])).size, 0);
});

test("the link works once, only for the wallet that asked, and not after 24 hours; the stored token is only a fingerprint", async () => {
  process.env.MAIL_TEST_ALLOWLIST = "alice@example.com,bob@example.com";
  const { alice, bob } = await team();
  await give(await cookieOf(alice), "alice@example.com");
  const token = tokenOf(sent[0]!.text);
  const [row] = await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, alice));
  assert.notEqual(row.pendingHash, token);
  assert.equal(row.pendingHash!.length, 64);
  assert.ok(!JSON.stringify(row).includes(token));
  // another wallet cannot use it
  assert.equal((await confirmAddress(db, bob, token)).status, 400);
  assert.equal((await confirmAddress(db, alice, "x".repeat(43))).status, 400);
  assert.equal((await confirmAddress(db, alice, token)).status, 200);
  assert.equal((await ownEmail(db, alice)).address, "alice@example.com");
  assert.equal((await confirmAddress(db, alice, token)).status, 400, "one use");
  // expired
  await giveAddress(db, bob, "bob@example.com");
  const t2 = tokenOf(sent[1]!.text);
  await db.update(schema.memberEmails).set({ pendingExpiresAt: new Date(Date.now() - 1000) }).where(eq(schema.memberEmails.wallet, bob));
  assert.equal((await confirmAddress(db, bob, t2)).status, 400);
  assert.equal((await ownEmail(db, bob)).address, null);
});

test("the confirm route needs the sign-in, the same origin and answers a GET with nothing", async () => {
  const { alice } = await team();
  assert.equal((await confirmRoute.POST(req("/api/partner/email/confirm", { method: "POST", body: { token: "x".repeat(43) } }))).status, 401);
  assert.equal((await confirmRoute.POST(req("/api/partner/email/confirm", { method: "POST", cookie: await cookieOf(alice), origin: "https://evil.example", body: { token: "x".repeat(43) } }))).status, 403);
  assert.equal((confirmRoute as Record<string, unknown>).GET, undefined);
});

test("a person reads only their own address; admin routes carry yes or no, never an address", async () => {
  process.env.MAIL_TEST_ALLOWLIST = "alice@example.com,bob@example.com";
  const { alice, bob } = await team();
  await give(await cookieOf(alice), "alice@example.com");
  await confirmAddress(db, alice, tokenOf(sent[0]!.text));
  await give(await cookieOf(bob), "bob@example.com");
  const mine = await (await emailRoute.GET(req("/api/partner/email", { cookie: await cookieOf(bob) }))).json();
  assert.equal(mine.address, null);
  assert.equal(mine.pending, "bob@example.com");
  assert.ok(!JSON.stringify(mine).includes("alice@example.com"));
  // the route takes no wallet or id from the request
  const probe = await (await emailRoute.GET(req(`/api/partner/email?wallet=${alice}`, { cookie: await cookieOf(bob) }))).json();
  assert.ok(!JSON.stringify(probe).includes("alice@example.com"));
  // an admin's list
  const account = fresh();
  await db.insert(schema.users).values({ walletAddress: account.address.toLowerCase(), displayName: "admin", role: "admin" });
  const message = createSiweMessage({ address: account.address, chainId: 421614, domain: HOST, nonce: await issueNonce(), uri: ORIGIN, version: "1", statement: "Sign in to Regen Bazaar as validator", issuedAt: new Date(), expirationTime: new Date(Date.now() + 300_000) });
  const si = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: { message, signature: await account.signMessage({ message }) } }));
  const cookie = (si.headers.get("set-cookie") ?? "").split(";")[0];
  const res = await partnersRoute.GET(req("/api/partners", { cookie }));
  const text = await res.text();
  assert.ok(!text.includes("@"), "no address in the admin list");
  const list = JSON.parse(text) as { members: { wallet: string; emailConfirmed: boolean }[] }[];
  const flags = Object.fromEntries(list[0]!.members.map((m) => [m.wallet, m.emailConfirmed]));
  assert.deepEqual(flags, { [alice]: true, [bob]: false });
});

test("only people on a team can keep an address; no sign-in is refused; a cross-site POST is refused", async () => {
  const stranger = fresh().address.toLowerCase();
  assert.equal((await emailRoute.GET(req("/api/partner/email"))).status, 401);
  assert.equal((await give(await cookieOf(stranger), "x@example.com")).status, 404);
  const { alice } = await team();
  assert.equal((await emailRoute.POST(req("/api/partner/email", { method: "POST", cookie: await cookieOf(alice), origin: "https://evil.example", body: { action: "give", email: "a@example.com" } }))).status, 403);
  assert.equal((await give(await cookieOf(alice), "not an address")).status, 422);
  assert.equal((await give(await cookieOf(alice), "a@example.com\nBcc: x@y.com")).status, 422);
  assert.equal(sent.length, 0);
});

test("mail goes out only where allowed: a partner that is not public mails only the test allow-list", async () => {
  const { alice, bob } = await team(false);
  await giveAddress(db, alice, "alice@example.com");
  assert.equal(sent.length, 0, "not public and not on the list");
  process.env.MAIL_TEST_ALLOWLIST = "alice@example.com";
  await db.update(schema.memberEmails).set({ pendingSentAt: null });
  await giveAddress(db, alice, "alice@example.com");
  assert.equal(sent.length, 1);
  await db.update(schema.partners).set({ public: true, slug: "partner-a" });
  await giveAddress(db, bob, "bob@example.com");
  assert.equal(sent.length, 2, "public partner");
});

test("with the mail server unset nothing is sent and the row waits", async () => {
  process.env.MAIL_TEST_ALLOWLIST = "alice@example.com";
  useTransportForTests(null);
  const { alice } = await team();
  const res = await give(await cookieOf(alice), "alice@example.com");
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.mail, "not-sent");
  assert.equal((await ownEmail(db, alice)).pending, "alice@example.com");
  assert.deepEqual(await sendMail({ to: "a@example.com", subject: "s", text: "t" }), { ok: false, reason: "off", hard: false, detail: "mail is not switched on" });
});

test("a failing mail server never fails the request, and a 5xx answer is a hard failure", async () => {
  process.env.MAIL_TEST_ALLOWLIST = "alice@example.com";
  useTransportForTests({ sendMail: (async () => { throw Object.assign(new Error("550 no such user"), { responseCode: 550 }); }) as never });
  const { alice } = await team();
  const res = await give(await cookieOf(alice), "alice@example.com");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).mail, "not-sent");
  const r = await sendMail({ to: "a@example.com", subject: "s", text: "t" });
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.hard, true);
});

test("headers: a line break anywhere is refused, and the library encodes what it is given", async () => {
  assert.equal((await sendMail({ to: "a@example.com\nBcc: x@y.com", subject: "s", text: "t" })).ok, false);
  assert.equal((await sendMail({ to: "a@example.com", subject: "Hi\r\nBcc: x@y.com", text: "t" })).ok, false);
  const json = nodemailer.createTransport({ jsonTransport: true });
  useTransportForTests(json);
  const ok = await sendMail({ to: "a@example.com", subject: "Confirm — ünï “quoted”", text: "body" });
  assert.equal(ok.ok, true);
  const out = (await json.sendMail({ from: "Regen Bazaar <notify@mail.regenbazaar.com>", to: "a@example.com", subject: "Confirm — ünï “quoted”", text: "body" })) as { message: string };
  const m = JSON.parse(out.message) as { subject: string; to: { address: string }[] };
  assert.equal(m.subject, "Confirm — ünï “quoted”");
  assert.equal(m.to[0].address, "a@example.com");
});

test("the link is built from the fixed site address, never from the request's Host, and does nothing by itself", async () => {
  process.env.MAIL_TEST_ALLOWLIST = "alice@example.com";
  const { alice } = await team();
  await emailRoute.POST(req("/api/partner/email", { method: "POST", cookie: await cookieOf(alice), host: "evil.example", body: { action: "give", email: "alice@example.com" } }));
  const links = sent[0]!.text.match(/https?:\/\/\S+/g) ?? [];
  assert.equal(links.length, 1);
  assert.ok(links[0].startsWith("https://app.regenbazaar.com/partner/email/confirm#t="));
  assert.ok(!sent[0]!.text.includes("evil.example"));
  // the token sits after the #, so the page that opens only shows a button: no query string, no state change on GET
  assert.ok(!links[0].includes("?"));
});

test("switches need an address and save; remove deletes the row; leaving every team deletes the address", async () => {
  process.env.MAIL_TEST_ALLOWLIST = "alice@example.com";
  const { alice, p } = await team();
  const c = await cookieOf(alice);
  const sw = (b: unknown) => emailRoute.POST(req("/api/partner/email", { method: "POST", cookie: c, body: b }));
  assert.equal((await sw({ action: "switches", claims: false, profile: true, impacts: true })).status, 409);
  await give(c, "alice@example.com");
  await confirmAddress(db, alice, tokenOf(sent[0]!.text));
  assert.equal((await sw({ action: "switches", claims: false, profile: true })).status, 422);
  assert.equal((await sw({ action: "switches", claims: false, profile: true, impacts: false })).status, 200);
  assert.deepEqual((await ownEmail(db, alice)).switches, { claims: false, profile: true, impacts: false });
  assert.equal((await sw({ action: "remove" })).status, 200);
  assert.equal((await db.select().from(schema.memberEmails)).length, 0);
  assert.deepEqual((await ownEmail(db, alice)).switches, { claims: true, profile: true, impacts: true });
  // leaving the team
  await giveAddress(db, alice, "alice@example.com");
  await dropAddressIfNoTeam(db, alice);
  assert.equal((await db.select().from(schema.memberEmails)).length, 1, "still on a team");
  await db.update(schema.partnerMembers).set({ removedAt: new Date() }).where(eq(schema.partnerMembers.partnerId, p.id));
  await dropAddressIfNoTeam(db, alice);
  assert.equal((await db.select().from(schema.memberEmails)).length, 0);
  await removeAddress(db, alice);
});

test("changing the address keeps the confirmed one working until the new one is confirmed; a second link too soon is refused", async () => {
  process.env.MAIL_TEST_ALLOWLIST = "old@example.com,new@example.com";
  const { alice } = await team();
  await giveAddress(db, alice, "old@example.com");
  await confirmAddress(db, alice, tokenOf(sent[0]!.text));
  assert.equal((await giveAddress(db, alice, "new@example.com")).status, 200);
  let own = await ownEmail(db, alice);
  assert.equal(own.address, "old@example.com");
  assert.equal(own.pending, "new@example.com");
  assert.equal((await giveAddress(db, alice, "new@example.com")).status, 429);
  await confirmAddress(db, alice, tokenOf(sent[1]!.text));
  own = await ownEmail(db, alice);
  assert.equal(own.address, "new@example.com");
  assert.equal(own.pending, null);
  assert.equal((await giveAddress(db, alice, "new@example.com")).status, 200, "the same confirmed address is a no-op");
  assert.equal(sent.length, 2);
});
