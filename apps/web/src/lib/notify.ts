// Partner notices by email (partner-notifications 3, steps c and d). Two jobs, both run by the recorder container:
//   deriveNotices — reads the action log from where it stopped and writes one outbox row per person who should be told;
//   sendDue       — hands waiting rows to the mail server within the rate limits, retries with a growing pause, gives up
//                   after 24 hours, counts hard failures, keeps the outbox clean.
// A notice never changes any state and is never a condition of an action. Security notices ignore the switches.
import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { actionLog, impactSubmissions, listings, memberEmails, notificationCursor, notificationSeen, notificationOutbox, partnerMembers, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { createHash } from "node:crypto";
import { mailOn, mayAllowlisted, sendMail } from "./mail-policy";
import { SWITCH_OF, buildNotice, type NoticeKind } from "./notify-templates";

const CURSOR = "action_log";
const CLAIM_CURSOR = "claims";
const NIL = "00000000-0000-0000-0000-000000000000";
const LAG_MS = 5_000; // let log rows still being written land before they are read
const SEEN_KEEP_MS = 30 * 86_400_000;
const LOOKBACK_MS = 15 * 60_000; // an action that commits late (its time is its start) is still found within this
const BACKOFF_MIN = [1, 5, 15, 60, 180, 360, 720];
const GIVE_UP_MS = 24 * 3600_000;
const KEEP_DAYS = 90;
const FAIL_AT = 3;

const lower = (s: string) => s.toLowerCase();
// The same fingerprint member-email.ts stores (sha256 of the token), without pulling the sign-in module into the recorder.
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** Log actions that tell the team something, and who is told. */
const WHO: Record<string, "owners" | "all"> = {
  partner_wallet_request: "owners",
  partner_wallet_confirm: "owners",
  partner_wallet_decline: "owners",
  partner_wallet_cancel: "owners",
  partner_stop_ask: "owners",
  partner_suspend: "owners",
  partner_resume: "owners",
  partner_member_add: "owners",
  partner_member_remove: "owners",
  partner_close: "owners",
  partner_pause: "owners",
  partner_reopen: "owners",
  partner_end_ask: "owners",
  partner_end_cancel: "owners",
  partner_end: "owners",
  partner_profile_approve: "owners",
  partner_profile_refuse: "owners",
  withdraw_approve: "all",
};

interface Person {
  wallet: string;
  role: string;
}

async function team(db: DB, partnerId: string): Promise<Person[]> {
  return db.select({ wallet: partnerMembers.wallet, role: partnerMembers.role }).from(partnerMembers).where(and(eq(partnerMembers.partnerId, partnerId), isNull(partnerMembers.removedAt)));
}

/** Those of `wallets` that may be written to for this kind: a confirmed address that works, and the switch on for optional kinds. */
async function reachable(db: DB, wallets: string[], kind: NoticeKind): Promise<string[]> {
  if (wallets.length === 0) return [];
  const rows = await db.select().from(memberEmails).where(and(inArray(memberEmails.wallet, wallets.map(lower)), sql`${memberEmails.address} is not null`, isNull(memberEmails.failingAt)));
  const sw = SWITCH_OF[kind];
  return rows.filter((r) => (sw === "claims" ? r.notifyClaims : sw === "profile" ? r.notifyProfile : sw === "impacts" ? r.notifyImpacts : true)).map((r) => r.wallet);
}

type Tx = Pick<DB, "insert">;
async function enqueue(db: Tx, rows: { kind: NoticeKind; partnerId: string | null; wallet: string; eventId: string | null; payload?: unknown }[]): Promise<number> {
  if (rows.length === 0) return 0;
  const made = await db
    .insert(notificationOutbox)
    .values(rows.map((r) => ({ kind: r.kind, partnerId: r.partnerId, recipientWallet: r.wallet, eventId: r.eventId, payload: r.payload ?? null })))
    .onConflictDoNothing()
    .returning({ id: notificationOutbox.id });
  return made.length;
}

/** The notice for a change of address, written by the page's own transaction: the person (their old address, still the
 *  current one) and every other owner of their teams are told. Nothing is written for a first address. */
export async function noticeEmailChange(db: DB, wallet: string): Promise<void> {
  wallet = lower(wallet);
  const mine = await db.select({ partnerId: partnerMembers.partnerId }).from(partnerMembers).where(and(eq(partnerMembers.wallet, wallet), isNull(partnerMembers.removedAt)));
  const owners = mine.length
    ? await db.select({ wallet: partnerMembers.wallet, partnerId: partnerMembers.partnerId }).from(partnerMembers).where(and(inArray(partnerMembers.partnerId, mine.map((m) => m.partnerId)), eq(partnerMembers.role, "owner"), isNull(partnerMembers.removedAt)))
    : [];
  const to = new Set([wallet, ...owners.map((o) => lower(o.wallet))]);
  const ok = new Set(await reachable(db, [...to], "email_change_asked"));
  // The person's own warning goes to the address they had when it was asked, also if it is retried after the new address was
  // confirmed (cleared when sent, given up or ended, like the confirmation token).
  const [own] = await db.select({ address: memberEmails.address }).from(memberEmails).where(eq(memberEmails.wallet, wallet)).limit(1);
  await enqueue(
    db,
    [...to].filter((w) => ok.has(w)).map((w) => ({ kind: "email_change_asked" as const, partnerId: owners.find((o) => lower(o.wallet) === w)?.partnerId ?? mine[0]?.partnerId ?? null, wallet: w, eventId: null, payload: w === wallet && own?.address ? { to: own.address } : undefined })),
  );
}

export interface DeriveResult {
  read: number;
  queued: number;
}

/** Reads new action-log rows (older than a few seconds) and queues the notices. The first run starts at "now". */
export async function deriveNotices(db: DB, now = new Date()): Promise<DeriveResult> {
  const [cur] = await db.select().from(notificationCursor).where(eq(notificationCursor.id, CURSOR)).limit(1);
  if (!cur) {
    await db.insert(notificationCursor).values({ id: CURSOR, lastAt: new Date(now.getTime() - LAG_MS), lastId: NIL }).onConflictDoNothing();
    return { read: 0, queued: 0 };
  }
  const horizon = new Date(now.getTime() - LAG_MS);
  // The cursor is only a lower bound minus a look-back; `notification_seen` says which events were already handled, so an
  // action that commits late is still read, and an event is never read twice.
  const events = await db
    .select()
    .from(actionLog)
    .where(and(gt(actionLog.createdAt, new Date(cur.lastAt.getTime() - LOOKBACK_MS)), lt(actionLog.createdAt, horizon), sql`${actionLog.id} not in (select event_id from notification_seen)`))
    .orderBy(asc(actionLog.createdAt), asc(actionLog.id))
    .limit(200);
  let queued = 0;
  for (const ev of events) {
    const kind = ev.action as NoticeKind;
    if (WHO[ev.action] && ev.result === "done" && !ev.error) {
      const partnerId = await partnerOf(db, ev);
      if (partnerId) {
        const people = await team(db, partnerId);
        const told = people.filter((p) => (WHO[ev.action] === "owners" ? p.role === "owner" : true)).map((p) => p.wallet);
        const extra: { kind: NoticeKind; wallet: string }[] = [];
        if (ev.action === "partner_member_add") {
          const w = (ev.after as { wallet?: unknown } | null)?.wallet;
          if (typeof w === "string") extra.push({ kind: "member_added_you", wallet: lower(w) });
        }
        // The person removed is told too (an owner removed by a stolen co-owner wallet is why): their address is kept until
        // this notice is sent or given up, and they get nothing after it.
        if (ev.action === "partner_member_remove") {
          const w = (ev.before as { wallet?: unknown } | null)?.wallet;
          if (typeof w === "string") extra.push({ kind: "member_removed_you", wallet: lower(w) });
        }
        const ok = new Set(await reachable(db, told, kind));
        const rows = told.filter((w) => ok.has(lower(w))).map((w) => ({ kind, partnerId, wallet: lower(w), eventId: ev.id }));
        for (const x of extra) if ((await reachable(db, [x.wallet], x.kind)).length) rows.push({ kind: x.kind, partnerId, wallet: x.wallet, eventId: ev.id });
        queued += await enqueue(db, rows);
      }
    }
    await db.insert(notificationSeen).values({ eventId: ev.id }).onConflictDoNothing();
    if (ev.createdAt > cur.lastAt) cur.lastAt = ev.createdAt;
  }
  if (events.length) await db.update(notificationCursor).set({ lastAt: cur.lastAt, lastId: events[events.length - 1]!.id }).where(eq(notificationCursor.id, CURSOR));
  // Handled events are kept far longer than the look-back, so an idle spell never lets one be read again.
  await db.delete(notificationSeen).where(lt(notificationSeen.seenAt, new Date(now.getTime() - SEEN_KEEP_MS)));
  return { read: events.length, queued };
}

// A deterministic id for an event that has no log row (a creator's claim, a claim's end), so the unique index of the outbox and
// the seen table treat it like any other event.
const eventUuid = (key: string) => {
  const h = createHash("sha256").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/**
 * The two optional notices that have no log row: a creator named the partner for an impact that now waits (status pending),
 * and a claimed impact was verified or rejected. Read from the submissions themselves by their change time with a cursor of
 * its own (look-back and seen table as for the log). Told: the whole team, those with the claims switch on.
 */
export async function deriveClaims(db: DB, now = new Date()): Promise<DeriveResult> {
  const [cur] = await db.select().from(notificationCursor).where(eq(notificationCursor.id, CLAIM_CURSOR)).limit(1);
  if (!cur) {
    await db.insert(notificationCursor).values({ id: CLAIM_CURSOR, lastAt: new Date(now.getTime() - LAG_MS), lastId: NIL }).onConflictDoNothing();
    return { read: 0, queued: 0 };
  }
  const horizon = new Date(now.getTime() - LAG_MS);
  const rows = await db
    .select({ id: impactSubmissions.id, partnerId: impactSubmissions.claimedPartnerId, status: impactSubmissions.status, at: impactSubmissions.updatedAt })
    .from(impactSubmissions)
    .where(and(sql`${impactSubmissions.claimedPartnerId} is not null`, gt(impactSubmissions.updatedAt, new Date(cur.lastAt.getTime() - LOOKBACK_MS)), lt(impactSubmissions.updatedAt, horizon)))
    .orderBy(asc(impactSubmissions.updatedAt), asc(impactSubmissions.id))
    .limit(200);
  let queued = 0;
  for (const r of rows) {
    const kind: NoticeKind | null = r.status === "pending_verification" ? "claim_named" : r.status === "verified" || r.status === "tokenized" ? "claim_verified" : r.status === "rejected" ? "claim_rejected" : null;
    if (kind && r.partnerId) {
      // Once per impact for the naming, once for its end (verified or rejected, whichever is seen first).
      const eventId = eventUuid(kind === "claim_named" ? `claim_named:${r.id}` : `claim_end:${r.id}`);
      const [done] = await db.select({ id: notificationSeen.eventId }).from(notificationSeen).where(eq(notificationSeen.eventId, eventId)).limit(1);
      if (!done) {
        const told = (await team(db, r.partnerId)).map((p) => p.wallet);
        const ok = new Set(await reachable(db, told, kind));
        queued += await enqueue(db, told.filter((w) => ok.has(lower(w))).map((w) => ({ kind, partnerId: r.partnerId, wallet: lower(w), eventId })));
        await db.insert(notificationSeen).values({ eventId }).onConflictDoNothing();
      }
    }
    if (r.at > cur.lastAt) cur.lastAt = r.at;
  }
  if (rows.length) await db.update(notificationCursor).set({ lastAt: cur.lastAt }).where(eq(notificationCursor.id, CLAIM_CURSOR));
  return { read: rows.length, queued };
}

async function partnerOf(db: DB, ev: typeof actionLog.$inferSelect): Promise<string | null> {
  if (!ev.objectId) return null;
  if (ev.objectType === "listing") {
    const [l] = await db.select({ partnerId: listings.partnerId }).from(listings).where(eq(listings.id, ev.objectId)).limit(1);
    return l?.partnerId ?? null;
  }
  return ev.objectType === "partner" ? lower(ev.objectId) : null;
}

/**
 * An address is kept only while its person is on a team. After a removal it stays until the notice of the removal is sent or
 * given up (a waiting row of theirs, or a removal event the notice maker has not read yet, keeps it).
 */
export async function dropOrphanAddresses(db: DB): Promise<void> {
  await db.execute(sql`
    delete from member_emails m
    where not exists (select 1 from partner_members pm where pm.wallet = m.wallet and pm.removed_at is null)
      and not exists (select 1 from notification_outbox o where o.recipient_wallet = m.wallet and o.state = 'waiting')
      and not exists (
        select 1 from action_log a
        left join notification_cursor c on c.id = ${CURSOR}
        where a.action = 'partner_member_remove' and a.before ->> 'wallet' = m.wallet
          and (c.id is null or a.created_at > c.last_at or (a.created_at = c.last_at and a.id > c.last_id)))`);
}

export interface SendLimits {
  perMinute: number;
  perDay: number;
}
export const limitsFromEnv = (): SendLimits => ({ perMinute: Math.max(1, Number(process.env.MAIL_RATE_PER_MINUTE) || 30), perDay: Math.max(1, Number(process.env.MAIL_RATE_PER_DAY) || 300) });

export interface SendResult {
  idle: boolean;
  sent: number;
  failed: number;
  held: number;
  retry: number;
}

async function finish(db: DB, id: string, state: "sent" | "failed" | "held", error: string | null, at = new Date()) {
  await db.update(notificationOutbox).set({ state, lastError: error, payload: null, ...(state === "sent" ? { sentAt: at } : {}) }).where(eq(notificationOutbox.id, id));
}

/** Sends what is due. With the mail server unset it does nothing and the rows stay waiting. */
export async function sendDue(db: DB, now = new Date(), limits: SendLimits = limitsFromEnv()): Promise<SendResult> {
  const out: SendResult = { idle: false, sent: 0, failed: 0, held: 0, retry: 0 };
  // Housekeeping first: a security notice or a link nobody sent within a day is over; rows older than 90 days go.
  await db.update(notificationOutbox).set({ state: "failed", lastError: "not sent within 24 hours", payload: null }).where(and(eq(notificationOutbox.state, "waiting"), lt(notificationOutbox.createdAt, new Date(now.getTime() - GIVE_UP_MS))));
  await db.delete(notificationOutbox).where(lt(notificationOutbox.createdAt, new Date(now.getTime() - KEEP_DAYS * 86_400_000)));
  await db.update(notificationOutbox).set({ payload: null }).where(and(sql`${notificationOutbox.state} <> 'waiting'`, sql`${notificationOutbox.payload} is not null`));
  await dropOrphanAddresses(db);
  if (!mailOn()) return { ...out, idle: true };

  const sentSince = async (since: Date) => Number((await db.select({ n: sql<number>`count(*)::int` }).from(notificationOutbox).where(and(eq(notificationOutbox.state, "sent"), gt(notificationOutbox.sentAt, since))))[0]?.n ?? 0);
  const clock = Math.max(now.getTime(), Date.now()); // the rolling window is read at the real time, not the start of a slow pass
  const room = Math.min(limits.perMinute - (await sentSince(new Date(clock - 60_000))), limits.perDay - (await sentSince(new Date(clock - 86_400_000))));
  if (room <= 0) return out;
  const due = await db
    .select()
    .from(notificationOutbox)
    .where(and(eq(notificationOutbox.state, "waiting"), lt(notificationOutbox.nextTryAt, new Date(now.getTime() + 1))))
    .orderBy(asc(notificationOutbox.createdAt))
    .limit(Math.min(room, 25));

  for (const row of due) {
    // One sender takes a row: the claim moves its next try forward, so a second pass or a crash never sends it twice at once.
    const pause = BACKOFF_MIN[Math.min(row.tries, BACKOFF_MIN.length - 1)]! * 60_000;
    const claimed = await db
      .update(notificationOutbox)
      .set({ tries: row.tries + 1, nextTryAt: new Date(now.getTime() + pause) })
      .where(and(eq(notificationOutbox.id, row.id), eq(notificationOutbox.state, "waiting"), eq(notificationOutbox.tries, row.tries)))
      .returning({ id: notificationOutbox.id });
    if (claimed.length === 0) continue;

    const hold = async (why: string) => (await finish(db, row.id, "held", why), void out.held++);
    const kind = row.kind as NoticeKind;
    const [m] = await db.select().from(memberEmails).where(eq(memberEmails.wallet, row.recipientWallet)).limit(1);
    const [partner] = row.partnerId ? await db.select({ name: partners.name, isPublic: partners.public }).from(partners).where(eq(partners.id, row.partnerId)).limit(1) : [];
    let address: string | null = null;
    let token: string | undefined;
    if (kind === "email_confirm") {
      token = (row.payload as { token?: string } | null)?.token;
      const ok = m && token && m.pendingHash === hashToken(token) && m.pendingExpiresAt && m.pendingExpiresAt > now;
      if (!ok) { await hold("the link is no longer valid"); continue; }
      address = m.pendingAddress;
    } else {
      address = m?.address ?? null;
      const asked = kind === "email_change_asked" ? (row.payload as { to?: string } | null)?.to : undefined;
      if (asked) address = asked;
      if (!m || !address) { await hold("no confirmed address"); continue; }
      if (m.failingAt) { await hold("the address does not work"); continue; }
      const sw = SWITCH_OF[kind];
      if ((sw === "claims" && !m.notifyClaims) || (sw === "profile" && !m.notifyProfile) || (sw === "impacts" && !m.notifyImpacts)) { await hold("switched off"); continue; }
      // Only a person who is still on a team is written to; the one notice that tells a person of their removal is the exception.
      const [still] = kind === "member_removed_you" ? [{ id: "removed" }] : await db.select({ id: partnerMembers.id }).from(partnerMembers).where(and(eq(partnerMembers.wallet, row.recipientWallet), isNull(partnerMembers.removedAt), ...(row.partnerId && !(kind === "email_change_asked" && asked) ? [eq(partnerMembers.partnerId, row.partnerId)] : []))).limit(1);
      if (!still) { await hold("not on a team any more"); continue; }
    }
    if (!address) { await hold("no address"); continue; }
    // A partner that is not public (or a person none of whose partners is public) is mailed only on the test allow-list.
    const publicOk = partner ? partner.isPublic : await anyPublic(db, row.recipientWallet);
    // Not held for good: the list may be filled in later; the row waits out its 24 hours.
    if (!publicOk && !mayAllowlisted(address)) {
      await db.update(notificationOutbox).set({ lastError: "partner not public, address not on the test list" }).where(eq(notificationOutbox.id, row.id));
      out.retry++;
      continue;
    }

    const [ev] = row.eventId ? await db.select({ at: actionLog.createdAt }).from(actionLog).where(eq(actionLog.id, row.eventId)).limit(1) : [];
    const msg = buildNotice({ kind, partnerId: row.partnerId, partnerName: partner?.name ?? "your partner", at: ev?.at ?? row.createdAt, token });
    const r = await sendMail({ to: address, ...msg });
    if (r.ok) {
      await finish(db, row.id, "sent", null);
      out.sent++;
    } else if (r.hard) {
      // The mail server refused this address inside the session. Three such refusals mark it as not working.
      await finish(db, row.id, "failed", r.detail);
      // A refusal by the old address (the warning) is not counted against the new one.
      if (kind !== "email_confirm" && m && address === m.address) {
        // Atomic and guarded by the destination: if the address was replaced while this was sent, nothing is counted.
        await db
          .update(memberEmails)
          .set({ hardBounces: sql`${memberEmails.hardBounces} + 1`, failingAt: sql`case when ${memberEmails.hardBounces} + 1 >= ${FAIL_AT} then coalesce(${memberEmails.failingAt}, ${now.toISOString()}::timestamptz) else ${memberEmails.failingAt} end`, updatedAt: now })
          .where(and(eq(memberEmails.id, m.id), eq(memberEmails.address, address)));
      }
      out.failed++;
    } else if (now.getTime() - row.createdAt.getTime() > GIVE_UP_MS || row.tries + 1 >= 12) {
      await finish(db, row.id, "failed", r.detail);
      out.failed++;
    } else {
      await db.update(notificationOutbox).set({ lastError: r.detail }).where(eq(notificationOutbox.id, row.id));
      out.retry++;
    }
  }
  return out;
}

async function anyPublic(db: DB, wallet: string): Promise<boolean> {
  const rows = await db.select({ p: partners.public }).from(partnerMembers).innerJoin(partners, eq(partnerMembers.partnerId, partners.id)).where(and(eq(partnerMembers.wallet, wallet), isNull(partnerMembers.removedAt)));
  return rows.some((r) => r.p);
}

/** One pass of the job: derive, then send. Never throws; the loop logs what it returns. */
export async function notifyOnce(db: DB, now = new Date()) {
  const derived = await deriveNotices(db, now);
  const claims = await deriveClaims(db, now);
  const sent = await sendDue(db, now);
  return { derived, claims, sent };
}
