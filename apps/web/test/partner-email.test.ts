// A team member's email address (notifications step b): given, confirmed by a link that works once for 24 hours, read only
// by its owner and never returned by an admin route. The web side sends no mail: the link is a row in the outbox for the
// sender (PR 2). Real handlers on PGlite.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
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
const { dropOrphanAddresses } = await import("../src/lib/notify");
const { normalizeEmail, giveAddress, confirmAddress, ownEmail, confirmedWallets, removeAddress } = await import("../src/lib/member-email");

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

beforeEach(async () => {
  for (const t of ["action_log", "validator_sessions", "creator_sessions", "auth_nonces", "notification_outbox", "member_emails", "partner_members", "partners"]) await db.execute(sql.raw(`delete from ${t}`));
  await db.execute(sql`delete from users`);
});
const outbox = async () => db.select().from(schema.notificationOutbox);
// The token the sender will put in the link: it is the outbox row's payload.
const tokenFor = async (wallet: string) => ((await outbox()).filter((r) => r.recipientWallet === wallet && r.kind === "email_confirm" && r.state === "waiting").at(-1)!.payload as { token: string }).token;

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

test("addresses are validated: one plain ASCII address, nothing that could ride into a header", () => {
  assert.equal(normalizeEmail("  Name@Example.COM "), "name@example.com");
  assert.equal(normalizeEmail("a@example.com\r\n"), "a@example.com", "only trailing space is trimmed away; nothing inside survives");
  for (const bad of ["", "a@b", "no-at.example.com", "a@@b.com", "a b@example.com", "a@example.com\nBcc: x@y.com", "a@example.com,b@example.com", '"a b"@example.com', "<a@example.com>", "ünï@example.com", "a@exämple.com", "a..b@example.com", ".a@example.com", "a.@example.com", "a@-example.com", `${"x".repeat(65)}@example.com`, 5, null]) {
    assert.equal(normalizeEmail(bad), null, String(bad));
  }
});

test("an unconfirmed address gets nothing: the page sends no mail, the link is an outbox row without the address", async () => {
  const { alice } = await team();
  const res = await give(await cookieOf(alice), "alice@example.com");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).mail, "queued");
  const rows = await outbox();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.kind, "email_confirm");
  assert.equal(rows[0]!.recipientWallet, alice);
  assert.equal(rows[0]!.state, "waiting");
  assert.ok(!JSON.stringify(rows).includes("alice@example.com"), "no address in the outbox");
  const own = await ownEmail(db, alice);
  assert.equal(own.address, null);
  assert.equal(own.pending, "alice@example.com");
  assert.equal((await confirmedWallets(db, [alice])).size, 0);
});

test("the link works once, only for the wallet that asked, and not after 24 hours; the stored token is only a fingerprint", async () => {
  const { alice, bob } = await team();
  await give(await cookieOf(alice), "alice@example.com");
  const token = await tokenFor(alice);
  const [row] = await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, alice));
  assert.notEqual(row!.pendingHash, token);
  assert.equal(row!.pendingHash!.length, 64);
  assert.ok(!JSON.stringify(row).includes(token), "the member row holds no token");
  assert.equal((await confirmAddress(db, bob, token)).status, 400, "another wallet");
  assert.equal((await confirmAddress(db, alice, "x".repeat(43))).status, 400);
  assert.equal((await confirmAddress(db, alice, token)).status, 200);
  assert.equal((await ownEmail(db, alice)).address, "alice@example.com");
  assert.equal((await confirmAddress(db, alice, token)).status, 400, "one use");
  await giveAddress(db, bob, "bob@example.com");
  const t2 = await tokenFor(bob);
  await db.update(schema.memberEmails).set({ pendingExpiresAt: new Date(Date.now() - 1000) }).where(eq(schema.memberEmails.wallet, bob));
  assert.equal((await confirmAddress(db, bob, t2)).status, 400, "after 24 hours");
  assert.equal((await ownEmail(db, bob)).address, null);
});

test("the confirm route needs the sign-in, the same origin and answers a GET with nothing", async () => {
  const { alice } = await team();
  assert.equal((await confirmRoute.POST(req("/api/partner/email/confirm", { method: "POST", body: { token: "x".repeat(43) } }))).status, 401);
  assert.equal((await confirmRoute.POST(req("/api/partner/email/confirm", { method: "POST", cookie: await cookieOf(alice), origin: "https://evil.example", body: { token: "x".repeat(43) } }))).status, 403);
  assert.equal((confirmRoute as Record<string, unknown>).GET, undefined);
});

test("a person reads only their own address; admin routes carry yes or no, never an address", async () => {
  const { alice, bob } = await team();
  await give(await cookieOf(alice), "alice@example.com");
  await confirmAddress(db, alice, await tokenFor(alice));
  await give(await cookieOf(bob), "bob@example.com");
  const mine = await (await emailRoute.GET(req("/api/partner/email", { cookie: await cookieOf(bob) }))).json();
  assert.equal(mine.address, null);
  assert.equal(mine.pending, "bob@example.com");
  assert.ok(!JSON.stringify(mine).includes("alice@example.com"));
  const probe = await (await emailRoute.GET(req(`/api/partner/email?wallet=${alice}`, { cookie: await cookieOf(bob) }))).json();
  assert.ok(!JSON.stringify(probe).includes("alice@example.com"), "the route takes no wallet from the request");
  const account = fresh();
  await db.insert(schema.users).values({ walletAddress: account.address.toLowerCase(), displayName: "admin", role: "admin" });
  const message = createSiweMessage({ address: account.address, chainId: 421614, domain: HOST, nonce: await issueNonce(), uri: ORIGIN, version: "1", statement: "Sign in to Regen Bazaar as validator", issuedAt: new Date(), expirationTime: new Date(Date.now() + 300_000) });
  const si = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: { message, signature: await account.signMessage({ message }) } }));
  const cookie = (si.headers.get("set-cookie") ?? "").split(";")[0];
  const text = await (await partnersRoute.GET(req("/api/partners", { cookie }))).text();
  assert.ok(!text.includes("@"), "no address in the admin list");
  const list = JSON.parse(text) as { members: { wallet: string; emailConfirmed: boolean }[] }[];
  assert.deepEqual(Object.fromEntries(list[0]!.members.map((m) => [m.wallet, m.emailConfirmed])), { [alice]: true, [bob]: false });
});

test("only people on a team can keep an address; no sign-in is refused; a cross-site POST is refused; bad input queues nothing", async () => {
  const stranger = fresh().address.toLowerCase();
  assert.equal((await emailRoute.GET(req("/api/partner/email"))).status, 401);
  assert.equal((await give(await cookieOf(stranger), "x@example.com")).status, 404);
  const { alice } = await team();
  assert.equal((await emailRoute.POST(req("/api/partner/email", { method: "POST", cookie: await cookieOf(alice), origin: "https://evil.example", body: { action: "give", email: "a@example.com" } }))).status, 403);
  assert.equal((await give(await cookieOf(alice), "not an address")).status, 422);
  assert.equal((await give(await cookieOf(alice), "a@example.com\nBcc: x@y.com")).status, 422);
  assert.equal((await outbox()).length, 0);
  assert.equal((await db.select().from(schema.memberEmails)).length, 0);
});

test("a new request replaces a link that has not gone out; a second one within a minute for the same address is refused", async () => {
  const { alice } = await team();
  await giveAddress(db, alice, "one@example.com");
  await giveAddress(db, alice, "two@example.com");
  const rows = await outbox();
  assert.equal(rows.length, 1, "one waiting link per person");
  assert.equal(((rows[0]!.payload as { token: string }).token.length > 20), true);
  assert.equal((await giveAddress(db, alice, "two@example.com")).status, 429);
  assert.equal((await ownEmail(db, alice)).pending, "two@example.com");
});

test("switches need an address and save; remove deletes the row; an address with no team is cleaned away", async () => {
  const { alice, p } = await team();
  const c = await cookieOf(alice);
  const sw = (b: unknown) => emailRoute.POST(req("/api/partner/email", { method: "POST", cookie: c, body: b }));
  assert.equal((await sw({ action: "switches", claims: false, profile: true, impacts: true })).status, 409);
  await give(c, "alice@example.com");
  await confirmAddress(db, alice, await tokenFor(alice));
  assert.equal((await sw({ action: "switches", claims: false, profile: true })).status, 422);
  assert.equal((await sw({ action: "switches", claims: false, profile: true, impacts: false })).status, 200);
  assert.deepEqual((await ownEmail(db, alice)).switches, { claims: false, profile: true, impacts: false });
  assert.equal((await sw({ action: "remove" })).status, 200);
  assert.equal((await db.select().from(schema.memberEmails)).length, 0);
  assert.deepEqual((await ownEmail(db, alice)).switches, { claims: true, profile: true, impacts: true });
  await giveAddress(db, alice, "alice@example.com");
  await dropOrphanAddresses(db);
  assert.equal((await db.select().from(schema.memberEmails)).length, 1, "still on a team");
  await db.update(schema.partnerMembers).set({ removedAt: new Date() }).where(eq(schema.partnerMembers.partnerId, p.id));
  assert.equal((await db.select().from(schema.memberEmails)).length, 1, "a waiting row of theirs keeps it");
  await db.delete(schema.notificationOutbox);
  await dropOrphanAddresses(db);
  assert.equal((await db.select().from(schema.memberEmails)).length, 0);
  await removeAddress(db, alice);
});

test("changing the address keeps the confirmed one working until the new one is confirmed", async () => {
  const { alice } = await team();
  await giveAddress(db, alice, "old@example.com");
  await confirmAddress(db, alice, await tokenFor(alice));
  assert.equal((await giveAddress(db, alice, "new@example.com")).status, 200);
  let own = await ownEmail(db, alice);
  assert.equal(own.address, "old@example.com");
  assert.equal(own.pending, "new@example.com");
  await confirmAddress(db, alice, await tokenFor(alice));
  own = await ownEmail(db, alice);
  assert.equal(own.address, "new@example.com");
  assert.equal(own.pending, null);
  const before = (await outbox()).length;
  assert.equal((await giveAddress(db, alice, "new@example.com")).status, 200, "the same confirmed address is a no-op");
  assert.equal((await outbox()).length, before);
});
