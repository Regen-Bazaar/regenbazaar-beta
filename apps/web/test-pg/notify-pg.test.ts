// The notification queries against a REAL Postgres through the postgres-js driver (what production runs). The PGlite tests
// cannot catch what only this driver refuses (a Date inside a raw sql template was one). Needs DATABASE_URL with the
// migrations applied; CI starts a postgres service and runs `pnpm --filter @rb/db migrate` first. Locally it skips.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";
import { createPostgresDb } from "@rb/db";
import * as schema from "@rb/db/schema";

const url = process.env.DATABASE_URL;
if (!url && process.env.CI) throw new Error("DATABASE_URL is required in CI: the real-Postgres check must run");
const skip = url ? false : "DATABASE_URL is not set (the real-Postgres check runs in CI)";

process.env.PUBLIC_SITE_URL = "https://app.regenbazaar.com";
const { db, client } = url ? createPostgresDb(url) : ({} as ReturnType<typeof createPostgresDb>);
const { deriveClaims, deriveNotices, sendDue, noticeEmailChange, dropOrphanAddresses } = await import("../src/lib/notify");
const { useTransportForTests } = await import("../src/lib/mail");
const { giveAddress, confirmAddress, ownEmail } = await import("../src/lib/member-email");

const wallet = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
const sent: string[] = [];
let failWith: Error | null = null;

before(async () => {
  if (skip) return;
  await db.execute(sql.raw("truncate table action_log, notification_outbox, notification_cursor, notification_seen, member_emails, partner_members, partner_wallets, partner_requests, listings, impact_submissions, organizations, partners cascade"));
  process.env.MAIL_SMTP_HOST = "172.20.0.1";
  useTransportForTests({ sendMail: (async (o: { to: string }) => { if (failWith) throw failWith; sent.push(o.to); return {}; }) as never });
});
after(async () => {
  useTransportForTests(null);
  if (!skip) await client.end();
});

test("every notification query runs on the real driver", { skip }, async () => {
  const [p] = await db.insert(schema.partners).values({ name: "Partner PG", payoutAddress: "0x" + "a".repeat(40), feeBps: 250, public: true, slug: "partner-pg" }).returning();
  const [o1, o2, m1] = [wallet(), wallet(), wallet()];
  await db.insert(schema.partnerMembers).values([
    { partnerId: p!.id, wallet: o1, role: "owner", name: "Owner one" },
    { partnerId: p!.id, wallet: o2, role: "owner", name: "Owner two" },
    { partnerId: p!.id, wallet: m1, role: "member", name: "Member one" },
  ]);

  // the address: give, confirm (the update that compares the link's expiry), read
  await giveAddress(db, o1, "o1@example.com");
  const [link] = await db.select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.kind, "email_confirm"));
  const token = (link!.payload as { token: string }).token;
  assert.equal((await confirmAddress(db, o1, token)).status, 200);
  assert.equal((await ownEmail(db, o1)).address, "o1@example.com");
  await giveAddress(db, o2, "o2@example.com");
  const t2 = (await db.select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.recipientWallet, o2)))[0]!.payload as { token: string };
  await confirmAddress(db, o2, t2.token);
  await db.delete(schema.notificationOutbox);

  // a change of an address that works: the warning rows
  await noticeEmailChange(db, o1);
  assert.ok((await db.select().from(schema.notificationOutbox)).length >= 1);
  await db.delete(schema.notificationOutbox);

  // derivation from the log: first pass sets the cursor, the second reads the event, the cleanup runs
  const t0 = new Date();
  await deriveNotices(db, t0);
  await db.insert(schema.actionLog).values({ action: "partner_suspend", objectType: "partner", objectId: p!.id, actorName: "admin", createdAt: new Date(t0.getTime() + 1000) });
  const r = await deriveNotices(db, new Date(t0.getTime() + 60_000));
  assert.equal(r.queued, 2);
  assert.equal((await deriveNotices(db, new Date(t0.getTime() + 90_000))).read, 0);

  // claims reader
  await deriveClaims(db, t0);
  const [org] = await db.insert(schema.organizations).values({ walletAddress: wallet(), name: "org", slug: "org-pg" }).returning();
  const [sub] = await db.insert(schema.impactSubmissions).values({ orgId: org!.id, title: "t", description: "d", status: "pending_verification", chainId: 421614, claimedPartnerId: p!.id }).returning();
  await db.update(schema.impactSubmissions).set({ updatedAt: new Date(t0.getTime() + 1000) }).where(eq(schema.impactSubmissions.id, sub!.id));
  assert.equal((await deriveClaims(db, new Date(t0.getTime() + 60_000))).queued, 2);

  // the sender: sends, housekeeping, orphan cleanup
  const s1 = await sendDue(db, new Date(Date.now() + 60_000));
  assert.ok(s1.sent >= 1);
  assert.ok(sent.includes("o1@example.com"));

  // the bounce counter: three hard refusals mark the address
  failWith = Object.assign(new Error("550 no such user"), { responseCode: 550 });
  for (let i = 0; i < 3; i++) {
    await db.insert(schema.notificationOutbox).values({ kind: "partner_resume", partnerId: p!.id, recipientWallet: o2 });
    await sendDue(db, new Date(Date.now() + (i + 2) * 3_600_000));
  }
  failWith = null;
  const [m] = await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, o2));
  assert.equal(m!.hardBounces, 3);
  assert.ok(m!.failingAt);

  // a removed person's address goes once nothing waits for it
  await db.update(schema.partnerMembers).set({ removedAt: new Date() }).where(eq(schema.partnerMembers.wallet, o1));
  await db.delete(schema.notificationOutbox);
  await dropOrphanAddresses(db);
  assert.equal((await db.select().from(schema.memberEmails).where(eq(schema.memberEmails.wallet, o1))).length, 0);
});
