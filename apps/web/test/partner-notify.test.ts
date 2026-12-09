// Partner notices by email (steps c and d): who is told of what, that a mail failure never reaches an action, retries do
// not send twice, a partner that is not public mails only the test list, the limits hold, and no message carries a link that
// acts, an amount or a full wallet address. Real code on PGlite; the mail transport records what it is given.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.PUBLIC_SITE_URL = "https://app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { deriveClaims, deriveNotices, sendDue, notifyOnce, noticeEmailChange, dropOrphanAddresses } = await import("../src/lib/notify");
const { buildNotice } = await import("../src/lib/notify-templates");
const { useTransportForTests } = await import("../src/lib/mail");
const { ownEmail, giveAddress, confirmAddress } = await import("../src/lib/member-email");

const db = await getDb();
const wallet = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
type Sent = { to: string; from: string; subject: string; text: string; envelope?: { from: string; to: string } };
const sent: Sent[] = [];
let failWith: (() => Error) | null = null;
const T0 = () => new Date();
const LATER = () => new Date(Date.now() + 60_000); // events "now" are older than the 5 second lag at this time

beforeEach(async () => {
  for (const t of ["action_log", "notification_outbox", "notification_cursor", "notification_seen", "member_emails", "partner_members", "partner_wallets", "partner_requests", "listings", "impact_submissions", "organizations", "partners"]) await db.execute(sql.raw(`delete from ${t}`));
  sent.length = 0;
  failWith = null;
  delete process.env.MAIL_TEST_ALLOWLIST;
  process.env.MAIL_SMTP_HOST = "172.20.0.1";
  useTransportForTests({ sendMail: (async (o: never) => { if (failWith) throw failWith(); sent.push(o); return {}; }) as never });
});
afterEach(() => (useTransportForTests(null), delete process.env.MAIL_SMTP_HOST));

async function setup(isPublic = true) {
  const [p] = await db.insert(schema.partners).values({ name: "Partner A", payoutAddress: "0x" + "a".repeat(40), feeBps: 250, public: isPublic, slug: isPublic ? "partner-a" : null }).returning();
  const [o1, o2, o3, m1, m2] = [wallet(), wallet(), wallet(), wallet(), wallet()];
  await db.insert(schema.partnerMembers).values([
    { partnerId: p!.id, wallet: o1, role: "owner", name: "Owner one" },
    { partnerId: p!.id, wallet: o2, role: "owner", name: "Owner two" },
    { partnerId: p!.id, wallet: o3, role: "owner", name: "Owner three" },
    { partnerId: p!.id, wallet: m1, role: "member", name: "Member one" },
    { partnerId: p!.id, wallet: m2, role: "member", name: "Member two" },
  ]);
  const confirm = (w: string, address: string) => db.insert(schema.memberEmails).values({ wallet: w, address, confirmedAt: new Date() });
  await confirm(o1, "o1@example.com");
  await confirm(o2, "o2@example.com");
  // o3 gave an address and has not confirmed it; m2 gave none
  await db.insert(schema.memberEmails).values({ wallet: o3, pendingAddress: "o3@example.com", pendingHash: "x".repeat(64), pendingExpiresAt: new Date(Date.now() + 3600_000) });
  await confirm(m1, "m1@example.com");
  return { p: p!, o1, o2, o3, m1, m2 };
}
const log = (action: string, partnerId: string, extra: Partial<typeof schema.actionLog.$inferInsert> = {}) =>
  db.insert(schema.actionLog).values({ action, objectType: "partner", objectId: partnerId, actorName: "x", createdAt: new Date(Date.now() + 1000), ...extra }).returning().then((r) => r[0]!);
const rows = () => db.select().from(schema.notificationOutbox);

test("history is never mailed: the first run only sets the cursor", async () => {
  const { p } = await setup();
  await log("partner_wallet_request", p.id, { createdAt: new Date(Date.now() - 3600_000) });
  const r = await deriveNotices(db, T0());
  assert.deepEqual(r, { read: 0, queued: 0 });
  assert.equal((await rows()).length, 0);
  assert.equal((await db.select().from(schema.notificationCursor)).length, 1);
});

test("a wallet change asked: one row per owner with a confirmed address, none for members, unconfirmed or address-less people", async () => {
  const { p, o1, o2 } = await setup();
  await deriveNotices(db, T0());
  await log("partner_wallet_request", p.id);
  const r = await deriveNotices(db, LATER());
  assert.equal(r.queued, 2);
  assert.deepEqual((await rows()).map((x) => x.recipientWallet).sort(), [o1, o2].sort());
  assert.ok((await rows()).every((x) => x.kind === "partner_wallet_request" && x.state === "waiting" && x.partnerId === p.id && x.eventId));
  // the same event is never read twice
  assert.equal((await deriveNotices(db, LATER())).queued, 0);
  assert.equal((await rows()).length, 2);
});

test("security notices ignore the switches; optional ones obey them; impacts go to members too", async () => {
  const { p, o1, o2, m1 } = await setup();
  await db.update(schema.memberEmails).set({ notifyClaims: false, notifyProfile: false, notifyImpacts: false }).where(eq(schema.memberEmails.wallet, o1));
  await deriveNotices(db, T0());
  await log("partner_suspend", p.id);
  await log("partner_profile_approve", p.id);
  const [l] = await listing(p.id);
  await log("withdraw_approve", l!.id, { objectType: "listing", before: { active: true } });
  await deriveNotices(db, LATER());
  const by = (k: string) => rows().then((r) => r.filter((x) => x.kind === k).map((x) => x.recipientWallet).sort());
  assert.deepEqual(await by("partner_suspend"), [o1, o2].sort(), "the switches do not apply");
  assert.deepEqual(await by("partner_profile_approve"), [o2], "o1 switched profile off");
  assert.deepEqual(await by("withdraw_approve"), [o2, m1].sort(), "owners and members, o1 switched impacts off");
});

async function listing(partnerId: string) {
  const [org] = await db.insert(schema.organizations).values({ walletAddress: wallet(), name: "org", slug: `org-${Math.random()}` }).returning();
  const [s] = await db.insert(schema.impactSubmissions).values({ orgId: org!.id, title: "t", description: "d", status: "tokenized", chainId: 421614 }).returning();
  return db.insert(schema.listings).values({ submissionId: s!.id, chainId: 421614, tokenId: String(Math.floor(Math.random() * 1e6)), totalIvWei: "1", maxEditions: 10, pricePerEdition: "1", currency: "0x" + "b".repeat(40), beneficiary: "0x" + "c".repeat(40), easUid: "0x" + "9".repeat(64), metadataUri: "ipfs://x", partnerId, partnerPayout: "0x" + "a".repeat(40) }).returning();
}

test("a failed log row (result failed or an error) tells nobody; a partner object is needed", async () => {
  const { p } = await setup();
  await deriveNotices(db, T0());
  await log("partner_suspend", p.id, { result: "failed", error: "boom" });
  await log("partner_resume", p.id, { error: "boom" });
  await log("partner_suspend", "00000000-0000-0000-0000-000000000000");
  await log("sign_in", p.id);
  await deriveNotices(db, LATER());
  assert.equal((await rows()).length, 0);
});

test("the person added is told too, when they have a confirmed address", async () => {
  const { p, o1, o2, m1 } = await setup();
  await deriveNotices(db, T0());
  await log("partner_member_add", p.id, { after: { wallet: m1, name: "Member one", role: "member" } });
  await deriveNotices(db, LATER());
  const kinds = (await rows()).map((x) => `${x.kind}:${x.recipientWallet}`).sort();
  assert.deepEqual(kinds, [`partner_member_add:${o1}`, `partner_member_add:${o2}`, `member_added_you:${m1}`].sort());
});

test("mail goes out: one message per row, from the signed domain's address, the envelope matches, rows end as sent without a payload", async () => {
  const { p, o1, o2 } = await setup();
  await deriveNotices(db, T0());
  await log("partner_wallet_request", p.id);
  await deriveNotices(db, LATER());
  const r = await sendDue(db, LATER());
  assert.equal(r.sent, 2);
  assert.deepEqual(sent.map((s) => s.to).sort(), ["o1@example.com", "o2@example.com"]);
  assert.ok(sent.every((s) => /<notify@mail\.regenbazaar\.com>$/.test(s.from) && s.envelope?.from === "notify@mail.regenbazaar.com" && s.envelope.to === s.to));
  assert.ok((await rows()).every((x) => x.state === "sent" && x.sentAt && x.payload === null && x.tries === 1));
  assert.equal((await sendDue(db, LATER())).sent, 0, "a sent row is never sent again");
  assert.equal(sent.length, 2);
  void o1; void o2;
});

test("a mail server that refuses does not touch the action: the row waits, retries later, and sends once", async () => {
  const { p } = await setup();
  await deriveNotices(db, T0());
  const ev = await log("partner_wallet_request", p.id); // the action itself is already done and logged
  await deriveNotices(db, LATER());
  failWith = () => Object.assign(new Error("421 try again"), { responseCode: 421 });
  const first = await sendDue(db, LATER());
  assert.equal(first.retry, 2);
  assert.equal(sent.length, 0);
  assert.ok((await rows()).every((x) => x.state === "waiting" && x.tries === 1 && x.lastError));
  assert.equal((await sendDue(db, LATER())).sent, 0, "not before its pause is over");
  failWith = null;
  const later = new Date(Date.now() + 10 * 60_000);
  assert.equal((await sendDue(db, later)).sent, 2);
  assert.equal(sent.length, 2, "twice in all, one per owner");
  assert.equal((await db.select().from(schema.actionLog).where(eq(schema.actionLog.id, ev.id))).length, 1);
});

test("a row older than 24 hours gives up; rows older than 90 days are deleted; payloads of ended rows are cleared", async () => {
  const { p, o1 } = await setup();
  const old = new Date(Date.now() - 25 * 3600_000);
  await db.insert(schema.notificationOutbox).values({ kind: "partner_suspend", partnerId: p.id, recipientWallet: o1, createdAt: old });
  await db.insert(schema.notificationOutbox).values({ kind: "partner_suspend", partnerId: p.id, recipientWallet: o1, createdAt: new Date(Date.now() - 91 * 86_400_000), state: "sent" });
  await db.insert(schema.notificationOutbox).values({ kind: "email_confirm", recipientWallet: o1, state: "failed", payload: { token: "t".repeat(43) } });
  await sendDue(db, new Date());
  const r = await rows();
  assert.equal(r.length, 2);
  assert.equal(r.find((x) => x.createdAt.getTime() === old.getTime())!.state, "failed");
  assert.ok(r.every((x) => x.payload === null));
  assert.equal(sent.length, 0);
});

test("a partner that is not public mails only addresses on the test list; a public one mails everyone", async () => {
  const { p, o1, o2 } = await setup(false);
  await deriveNotices(db, T0());
  await log("partner_suspend", p.id);
  await deriveNotices(db, LATER());
  process.env.MAIL_TEST_ALLOWLIST = "o2@example.com";
  await sendDue(db, LATER());
  assert.deepEqual(sent.map((s) => s.to), ["o2@example.com"]);
  const state = Object.fromEntries((await rows()).map((x) => [x.recipientWallet, x.state]));
  assert.deepEqual(state, { [o1]: "waiting", [o2]: "sent" });
  assert.equal((await rows()).find((x) => x.recipientWallet === o1)!.lastError, "partner not public, address not on the test list");
  // the list is filled in later: the waiting row goes out once its pause is over
  process.env.MAIL_TEST_ALLOWLIST = "o2@example.com,o1@example.com";
  await sendDue(db, new Date(Date.now() + 10 * 60_000));
  assert.equal(sent.filter((s) => s.to === "o1@example.com").length, 1);
  // public
  await db.update(schema.partners).set({ public: true, slug: "partner-a" });
  process.env.MAIL_TEST_ALLOWLIST = "";
  await log("partner_resume", p.id);
  await deriveNotices(db, LATER());
  await sendDue(db, new Date(Date.now() + 20 * 60_000));
  assert.equal(sent.filter((s) => s.to === "o1@example.com").length, 2);
});

test("with the mail server unset nothing is sent and the rows stay waiting", async () => {
  delete process.env.MAIL_SMTP_HOST;
  useTransportForTests(null);
  const { p } = await setup();
  await deriveNotices(db, T0());
  await log("partner_suspend", p.id);
  const r = await notifyOnce(db, LATER());
  assert.equal(r.sent.idle, true);
  assert.equal(r.derived.queued, 2);
  assert.ok((await rows()).every((x) => x.state === "waiting" && x.tries === 0));
});

test("the limits hold: per minute and per day", async () => {
  const { p } = await setup();
  await deriveNotices(db, T0());
  await log("partner_suspend", p.id);
  await log("partner_resume", p.id);
  await deriveNotices(db, LATER());
  assert.equal((await rows()).length, 4);
  const now = LATER();
  assert.equal((await sendDue(db, now, { perMinute: 2, perDay: 300 })).sent, 2);
  assert.equal((await sendDue(db, now, { perMinute: 2, perDay: 300 })).sent, 0, "the minute is full");
  const next = new Date(now.getTime() + 5 * 60_000);
  assert.equal((await sendDue(db, next, { perMinute: 30, perDay: 3 })).sent, 1, "the day allows one more");
  assert.equal((await sendDue(db, next, { perMinute: 30, perDay: 3 })).sent, 0);
});

test("three hard refusals mark an address as not working: the cabinet says so, no more notices are queued or sent to it", async () => {
  const { p, o1, o2 } = await setup();
  await deriveNotices(db, T0());
  failWith = () => Object.assign(new Error("550 no such user"), { responseCode: 550 });
  for (const a of ["partner_suspend", "partner_resume", "partner_close"]) {
    await log(a, p.id);
    await deriveNotices(db, LATER());
    await sendDue(db, LATER());
  }
  const [m] = await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, o1));
  assert.equal(m!.hardBounces, 3);
  assert.ok(m!.failingAt);
  assert.equal((await ownEmail(db, o1)).failing, true);
  assert.equal((await ownEmail(db, o2)).failing, true);
  failWith = null;
  await log("partner_end", p.id);
  assert.equal((await deriveNotices(db, LATER())).queued, 0, "nobody reachable now");
  // a new confirmed address clears it
  await db.insert(schema.notificationOutbox).values({ kind: "partner_end", recipientWallet: o1 }); // unrelated waiting row
  await giveAddress(db, o1, "fresh@example.com");
  const token = ((await rows()).find((x) => x.kind === "email_confirm")!.payload as { token: string }).token;
  await confirmAddress(db, o1, token);
  assert.equal((await ownEmail(db, o1)).failing, false);
});

test("the confirmation link is mailed from the outbox, once, only while valid; the payload is cleared after", async () => {
  const { o1 } = await setup();
  await db.delete(schema.memberEmails).where(eq(schema.memberEmails.wallet, o1));
  await giveAddress(db, o1, "new@example.com");
  const r = await sendDue(db, LATER());
  assert.equal(r.sent, 1);
  assert.equal(sent[0]!.to, "new@example.com");
  assert.match(sent[0]!.text, /https:\/\/app\.regenbazaar\.com\/partner\/email\/confirm#t=[A-Za-z0-9_-]{40,}/);
  assert.ok((await rows()).every((x) => x.payload === null));
  // an expired link is not mailed
  await giveAddress(db, o1, "other@example.com").catch(() => null);
  await db.update(schema.memberEmails).set({ pendingExpiresAt: new Date(Date.now() - 1000), pendingSentAt: null }).where(eq(schema.memberEmails.wallet, o1));
  await giveAddress(db, o1, "third@example.com");
  await db.update(schema.memberEmails).set({ pendingExpiresAt: new Date(Date.now() - 1000) }).where(eq(schema.memberEmails.wallet, o1));
  await sendDue(db, new Date(Date.now() + 120_000));
  assert.equal(sent.length, 1);
  assert.equal((await rows()).find((x) => x.state === "held")?.lastError, "the link is no longer valid");
});

test("a change of an address that works tells the person at the old address and the other owners; a first address tells nobody", async () => {
  const { o1, o2 } = await setup();
  await db.delete(schema.memberEmails).where(eq(schema.memberEmails.wallet, o2));
  await noticeEmailChange(db, o1);
  assert.deepEqual((await rows()).map((x) => x.recipientWallet), [o1], "o2 has no confirmed address; o3 none; only o1 is reachable");
  await db.delete(schema.notificationOutbox);
  // through the page: first address
  const fresh = wallet();
  await db.insert(schema.partnerMembers).values({ partnerId: (await db.select().from(schema.partners))[0]!.id, wallet: fresh, role: "member", name: "New" });
  await giveAddress(db, fresh, "first@example.com");
  assert.equal((await rows()).filter((x) => x.kind === "email_change_asked").length, 0);
  // through the page: a change
  await giveAddress(db, o1, "changed@example.com");
  const kinds = (await rows()).filter((x) => x.kind === "email_change_asked").map((x) => x.recipientWallet);
  assert.deepEqual(kinds, [o1]);
});

test("a message never has an acting link, an amount or a full wallet address; a hostile partner name stays in the body", async () => {
  const kinds = ["email_change_asked", "partner_wallet_request", "partner_wallet_confirm", "partner_wallet_decline", "partner_wallet_cancel", "partner_stop_ask", "partner_suspend", "partner_resume", "partner_member_add", "partner_member_remove", "member_added_you", "member_removed_you", "partner_close", "partner_pause", "partner_reopen", "partner_end_ask", "partner_end_cancel", "partner_end", "partner_profile_approve", "partner_profile_refuse", "withdraw_approve"] as const;
  const name = 'Evil "Co"\nBcc: x@y.com — ünï';
  const id = "11111111-1111-1111-1111-111111111111";
  const json = nodemailer.createTransport({ jsonTransport: true });
  for (const kind of kinds) {
    const n = buildNotice({ kind, partnerId: id, partnerName: name, at: new Date("2026-12-09T10:00:00Z") });
    const links = n.text.match(/https?:\/\/\S+/g) ?? [];
    assert.equal(links.length, 1, kind);
    assert.ok(/^https:\/\/app\.regenbazaar\.com\/partner\?tab=(overview|impacts|profile|team)&p=1111/.test(links[0]!), kind);
    assert.ok(!/[?&](confirm|approve|cancel|sign|token|action|decide)=/i.test(links[0]!), kind);
    assert.ok(!/0x[0-9a-fA-F]{40}/.test(n.text), kind);
    assert.ok(!/\b\d+(\.\d+)?\s?(USDC|USDT|ETH|CELO|USD)\b|[$€£]\s?\d/i.test(n.text), kind);
    assert.ok(n.text.includes("Regen Bazaar never asks for a signature or a wallet address by mail."), kind);
    assert.ok(!n.subject.includes("Evil") && !/[\r\n]/.test(n.subject), kind);
    const out = (await json.sendMail({ from: "Regen Bazaar <notify@mail.regenbazaar.com>", to: "a@example.com", subject: n.subject, text: n.text })) as { message: string };
    const m = JSON.parse(out.message) as { subject: string; bcc?: unknown };
    assert.equal(m.subject, n.subject);
    assert.equal(m.bcc, undefined, "a name with a line break cannot add a header");
  }
  const c = buildNotice({ kind: "email_confirm", partnerId: null, partnerName: "", at: new Date(), token: "t".repeat(43) });
  assert.equal((c.text.match(/https?:\/\/\S+/g) ?? []).length, 1);
});

test("a switch turned off after a notice was queued holds it at send time", async () => {
  const { p, o1 } = await setup();
  await deriveNotices(db, T0());
  await log("partner_profile_approve", p.id);
  await deriveNotices(db, LATER());
  await db.update(schema.memberEmails).set({ notifyProfile: false }).where(eq(schema.memberEmails.wallet, o1));
  await sendDue(db, LATER());
  assert.ok(!sent.some((s) => s.to === "o1@example.com"));
  assert.equal((await rows()).find((x) => x.recipientWallet === o1)!.state, "held");
});

test("the real transport speaks plain SMTP to the host and port from the env: no TLS, no login, the signed envelope sender; a 550 on the recipient is a hard failure", async () => {
  const { createServer } = await import("node:net");
  const { sendMail } = await import("../src/lib/mail");
  const seen: string[] = [];
  let refuse = false;
  const server = createServer((sock) => {
    let data = false;
    let buf = "";
    sock.write("220 test ESMTP\r\n");
    sock.on("data", (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (data) {
          if (line === ".") (data = false, sock.write("250 queued\r\n"));
          continue;
        }
        seen.push(line.split(" ").slice(0, 2).join(" "));
        if (/^EHLO/i.test(line)) sock.write("250-test\r\n250 8BITMIME\r\n");
        else if (/^MAIL FROM/i.test(line)) (seen.push(line), sock.write("250 ok\r\n"));
        else if (/^RCPT TO/i.test(line)) sock.write(refuse ? "550 no such user\r\n" : "250 ok\r\n");
        else if (/^DATA/i.test(line)) (data = true, sock.write("354 go\r\n"));
        else if (/^QUIT/i.test(line)) (sock.write("221 bye\r\n"), sock.end());
        else sock.write("250 ok\r\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    useTransportForTests(null);
    process.env.MAIL_SMTP_HOST = "127.0.0.1";
    process.env.MAIL_SMTP_PORT = String(port);
    assert.deepEqual(await sendMail({ to: "a@example.com", subject: "Hi", text: "body" }), { ok: true });
    assert.ok(seen.some((l) => /^MAIL FROM:<notify@mail\.regenbazaar\.com>/i.test(l)), seen.join(" | "));
    assert.ok(!seen.some((l) => /^(STARTTLS|AUTH)/i.test(l)), "no TLS and no login");
    refuse = true;
    const r = await sendMail({ to: "gone@example.com", subject: "Hi", text: "body" });
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.hard, true);
  } finally {
    server.close();
  }
});

test("a removed person gets exactly one notice, their address stays until it is sent and is gone after, and they get nothing later", async () => {
  const { p, o1, o2, m1 } = await setup();
  await deriveNotices(db, T0());
  // a notice queued before the removal, still waiting
  await log("partner_suspend", p.id);
  await deriveNotices(db, LATER());
  await db.update(schema.partnerMembers).set({ removedAt: new Date() }).where(eq(schema.partnerMembers.wallet, m1));
  await log("partner_member_remove", p.id, { before: { wallet: m1, name: "Member one", role: "member" } });
  await deriveNotices(db, LATER());
  await dropOrphanAddresses(db);
  assert.equal((await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, m1))).length, 1, "kept while the notice waits");
  await sendDue(db, LATER());
  const toM1 = sent.filter((x) => x.to === "m1@example.com");
  assert.equal(toM1.length, 1);
  assert.match(toM1[0]!.subject, /removed from a partner team/);
  assert.equal((await rows()).filter((x) => x.recipientWallet === m1 && x.kind === "member_removed_you").length, 1);
  await sendDue(db, LATER());
  assert.equal((await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, m1))).length, 0, "gone once sent");
  // later events never reach them
  await log("partner_resume", p.id);
  await deriveNotices(db, LATER());
  await sendDue(db, LATER());
  assert.equal(sent.filter((x) => x.to === "m1@example.com").length, 1);
  assert.deepEqual((await rows()).filter((x) => x.recipientWallet === m1).map((x) => x.kind), ["member_removed_you"]);
  void o1; void o2;
});

test("a removed owner is told too; an address is kept while the removal event is not yet read; given up notices free it", async () => {
  const { p, o2 } = await setup();
  await deriveNotices(db, T0());
  await db.update(schema.partnerMembers).set({ removedAt: new Date() }).where(eq(schema.partnerMembers.wallet, o2));
  await log("partner_member_remove", p.id, { before: { wallet: o2, name: "Owner two", role: "owner" } });
  await dropOrphanAddresses(db);
  assert.equal((await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, o2))).length, 1, "the event is not read yet");
  await deriveNotices(db, LATER());
  assert.ok((await rows()).some((x) => x.recipientWallet === o2 && x.kind === "member_removed_you"));
  // never sent (mail down): after 24 hours it is given up and the address goes
  await db.update(schema.notificationOutbox).set({ createdAt: new Date(Date.now() - 25 * 3600_000) });
  await sendDue(db, new Date());
  assert.equal((await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, o2))).length, 0);
});

test("a log line and its action are one transaction: a rolled-back move leaves no line, a committed one always has it", async () => {
  const { applyMove } = await import("../src/lib/partner-state");
  const { confirmChange, cancelChange } = await import("../src/lib/partner-wallet");
  const { logActionIn } = await import("../src/lib/action-log");
  const { p, o1 } = await setup();
  const by = { wallet: o1, name: "x", source: "partner" } as never;
  const lines = async (a: string) => (await db.select().from(schema.actionLog).where(eq(schema.actionLog.action, a))).length;
  const status = async () => (await db.select().from(schema.partners).where(eq(schema.partners.id, p.id)))[0]!.status;
  const before = await status();
  // the line fails after the state change: the change is undone
  await assert.rejects(applyMove(db, p.id, "close", by, null, async (tx) => { await logActionIn(tx, null, { action: "partner_close", objectType: "partner", objectId: p.id }); throw new Error("boom"); }));
  assert.equal(await status(), before);
  assert.equal(await lines("partner_close"), 0);
  // committed: the line is there
  const done = await applyMove(db, p.id, "close", by, null, async (tx, r) => { await logActionIn(tx, null, { action: "partner_close", objectType: "partner", objectId: p.id, before: { status: r.before }, after: { status: r.after } }); });
  assert.ok(done.ok);
  assert.equal(await lines("partner_close"), 1);
  assert.notEqual(await status(), before);
  // a wallet change answered: same
  const [w] = await db.insert(schema.partnerWallets).values({ partnerId: p.id, network: "all", address: "0x" + "d".repeat(40), kind: "other", askedBy: o1, askedByName: "x", signed: {} }).returning();
  const admin = { wallet: wallet(), name: "admin" };
  await assert.rejects(confirmChange(db, p.id, w!.id, admin, async (tx) => { await logActionIn(tx, null, { action: "partner_wallet_confirm", objectType: "partner", objectId: p.id }); throw new Error("boom"); }));
  assert.equal((await db.select().from(schema.partnerWallets).where(eq(schema.partnerWallets.id, w!.id)))[0]!.status, "pending");
  assert.equal(await lines("partner_wallet_confirm"), 0);
  assert.equal((await confirmChange(db, p.id, w!.id, admin, async (tx) => { await logActionIn(tx, null, { action: "partner_wallet_confirm", objectType: "partner", objectId: p.id }); })).status, 200);
  assert.equal(await lines("partner_wallet_confirm"), 1);
  // an owner takes it back: the change and its line together
  assert.equal((await cancelChange(db, p.id, o1, { requestId: w!.id })).status, 200);
  assert.equal(await lines("partner_wallet_cancel"), 1);
  assert.equal((await db.select().from(schema.partnerWallets).where(eq(schema.partnerWallets.id, w!.id)))[0]!.status, "cancelled");
});

test("an action that commits late is still read; an event is never read twice; a name cannot bring a link or an address; the old address gets the warning even after the new one is confirmed", async () => {
  const { p, o1 } = await setup();
  await deriveNotices(db, T0());
  // a later action is read first, then an earlier-stamped one commits
  await log("partner_resume", p.id, { createdAt: new Date(Date.now() + 2000) });
  await deriveNotices(db, new Date(Date.now() + 30_000));
  await log("partner_suspend", p.id, { createdAt: new Date(Date.now() + 1000) });
  await deriveNotices(db, new Date(Date.now() + 60_000));
  const k = (await rows()).map((x) => x.kind);
  assert.equal(k.filter((x) => x === "partner_suspend").length, 2);
  assert.equal(k.filter((x) => x === "partner_resume").length, 2);
  assert.equal((await deriveNotices(db, new Date(Date.now() + 90_000))).queued, 0);
  // names
  const n = buildNotice({ kind: "partner_suspend", partnerId: p.id, partnerName: "Acme https://example.com/x 0x" + "a".repeat(40), at: new Date() });
  assert.ok(!/https?:|0x[0-9a-f]{40}/i.test(n.text.replace(/https:\/\/app\.regenbazaar\.com\S*/, "")), n.text);
  assert.match(n.text, /Acme/);
  // the warning goes to the old address
  await db.delete(schema.notificationOutbox);
  await giveAddress(db, o1, "new@example.com");
  const [warn] = (await rows()).filter((x) => x.kind === "email_change_asked" && x.recipientWallet === o1);
  assert.deepEqual(warn!.payload, { to: "o1@example.com" });
  const token = ((await rows()).find((x) => x.kind === "email_confirm")!.payload as { token: string }).token;
  await confirmAddress(db, o1, token);
  await sendDue(db, new Date(Date.now() + 60_000));
  assert.ok(sent.some((x) => x.to === "o1@example.com" && /address in the partner cabinet was changed/.test(x.subject)));
  // membership in another partner does not let a notice for a partner one left go out
  const [q] = await db.insert(schema.partners).values({ name: "Partner B", payoutAddress: "0x" + "b".repeat(40), feeBps: 250, public: true, slug: "b" }).returning();
  await db.insert(schema.partnerMembers).values({ partnerId: q!.id, wallet: o1, role: "owner", name: "o1 in B" });
  await db.insert(schema.notificationOutbox).values({ kind: "partner_suspend", partnerId: p.id, recipientWallet: o1 });
  await db.update(schema.partnerMembers).set({ removedAt: new Date() }).where(eq(schema.partnerMembers.partnerId, p.id));
  sent.length = 0;
  await sendDue(db, new Date(Date.now() + 120_000));
  assert.equal(sent.length, 0);
});

test("handled events are kept through a long idle spell; names lose schemes and bare domains", async () => {
  const { p } = await setup();
  await deriveNotices(db, T0());
  await log("partner_suspend", p.id);
  await deriveNotices(db, new Date(Date.now() + 60_000));
  const n = (await rows()).length;
  assert.equal(n, 2);
  // three hours later, nothing new: the event is not read again
  const idle = new Date(Date.now() + 3 * 3600_000);
  assert.equal((await deriveNotices(db, idle)).queued, 0);
  assert.equal((await deriveNotices(db, new Date(idle.getTime() + 60_000))).read, 0);
  assert.equal((await rows()).length, n);
  const nm = (name: string) => buildNotice({ kind: "partner_suspend", partnerId: p.id, partnerName: name, at: new Date() }).text;
  for (const bad of ["Acme ftp://example.com/x", "Acme example.com", "Acme www.example.org/a", "Acme sub.example.co.uk"]) assert.ok(!/ftp:|example/.test(nm(bad)), bad);
  assert.match(nm("Acme Reef Co"), /Acme Reef Co/);
});

test("a refusal by the old address after the new one is confirmed does not count against the new one", async () => {
  const { p, o1 } = await setup();
  await db.delete(schema.notificationOutbox);
  await giveAddress(db, o1, "new@example.com");
  const token = ((await rows()).find((x) => x.kind === "email_confirm")!.payload as { token: string }).token;
  await confirmAddress(db, o1, token);
  failWith = () => Object.assign(new Error("550 gone"), { responseCode: 550 });
  await sendDue(db, new Date(Date.now() + 60_000));
  const [m] = await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, o1));
  assert.equal(m!.address, "new@example.com");
  assert.equal(m!.hardBounces, 0);
  void p;
});

test("the rolling limit reads the real time: a slow pass that started long ago does not count sends outside the real minute", async () => {
  const { p, o1 } = await setup();
  await deriveNotices(db, T0());
  await log("partner_suspend", p.id);
  await deriveNotices(db, LATER());
  // a send 90 seconds ago; the pass started 60 seconds ago, so its own window would reach back 2 minutes
  await db.insert(schema.notificationOutbox).values({ kind: "partner_resume", partnerId: p.id, recipientWallet: o1, state: "sent", sentAt: new Date(Date.now() - 90_000) });
  const started = new Date(Date.now() - 60_000);
  await db.update(schema.notificationOutbox).set({ nextTryAt: new Date(Date.now() - 120_000) });
  assert.equal((await sendDue(db, started, { perMinute: 1, perDay: 300 })).sent, 1);
});

test("claims: a creator naming the partner and a claimed impact's end are told once, to the whole team with the claims switch on", async () => {
  const { p, o1, o2, m1 } = await setup();
  await db.update(schema.memberEmails).set({ notifyClaims: false }).where(eq(schema.memberEmails.wallet, o2));
  await deriveClaims(db, T0());
  const [org] = await db.insert(schema.organizations).values({ walletAddress: wallet(), name: "org", slug: `org-${Math.random()}` }).returning();
  const [sub] = await db.insert(schema.impactSubmissions).values({ orgId: org!.id, title: "t", description: "d", status: "pending_verification", chainId: 421614, claimedPartnerId: p.id }).returning();
  await db.update(schema.impactSubmissions).set({ updatedAt: new Date(Date.now() + 1000) }).where(eq(schema.impactSubmissions.id, sub!.id));
  const later = new Date(Date.now() + 60_000);
  assert.equal((await deriveClaims(db, later)).queued, 2, "o1 and m1; o2 switched claims off; o3 and m2 have no confirmed address");
  assert.deepEqual((await rows()).map((x) => `${x.kind}:${x.recipientWallet}`).sort(), [`claim_named:${m1}`, `claim_named:${o1}`].sort());
  assert.equal((await deriveClaims(db, new Date(later.getTime() + 60_000))).queued, 0, "once");
  // verified
  await db.update(schema.impactSubmissions).set({ status: "verified", updatedAt: new Date(Date.now() + 120_000) }).where(eq(schema.impactSubmissions.id, sub!.id));
  assert.equal((await deriveClaims(db, new Date(Date.now() + 240_000))).queued, 2);
  assert.equal((await rows()).filter((x) => x.kind === "claim_verified").length, 2);
  // a later tokenized state does not tell again
  await db.update(schema.impactSubmissions).set({ status: "tokenized", updatedAt: new Date(Date.now() + 300_000) }).where(eq(schema.impactSubmissions.id, sub!.id));
  assert.equal((await deriveClaims(db, new Date(Date.now() + 420_000))).queued, 0);
  // an impact without a claim tells nobody
  const [free] = await db.insert(schema.impactSubmissions).values({ orgId: org!.id, title: "t2", description: "d", status: "rejected", chainId: 421614 }).returning();
  await db.update(schema.impactSubmissions).set({ updatedAt: new Date(Date.now() + 500_000) }).where(eq(schema.impactSubmissions.id, free!.id));
  assert.equal((await deriveClaims(db, new Date(Date.now() + 600_000))).queued, 0);
});

test("claims: a rejection is its own notice; the mail never carries an amount or a second link", async () => {
  const { p } = await setup();
  await deriveClaims(db, T0());
  const [org] = await db.insert(schema.organizations).values({ walletAddress: wallet(), name: "org", slug: `org-${Math.random()}` }).returning();
  const [sub] = await db.insert(schema.impactSubmissions).values({ orgId: org!.id, title: "t", description: "d", status: "rejected", chainId: 421614, claimedPartnerId: p.id }).returning();
  await db.update(schema.impactSubmissions).set({ updatedAt: new Date(Date.now() + 1000) }).where(eq(schema.impactSubmissions.id, sub!.id));
  await deriveClaims(db, new Date(Date.now() + 60_000));
  assert.ok((await rows()).every((x) => x.kind === "claim_rejected"));
  for (const kind of ["claim_named", "claim_verified", "claim_rejected"] as const) {
    const n = buildNotice({ kind, partnerId: p.id, partnerName: "Partner A", at: new Date() });
    assert.equal((n.text.match(/https?:\/\/\S+/g) ?? []).length, 1);
    assert.ok(!/0x[0-9a-f]{40}|\d\s?(USDC|ETH|USD)/i.test(n.text));
    assert.ok(n.text.includes("Regen Bazaar never asks for a signature or a wallet address by mail."));
  }
});
