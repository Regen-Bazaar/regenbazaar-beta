// Purchase record job, command line (runs in the `recorder` container; needs DATABASE_URL).
//   node --import tsx scripts/purchase-record.ts loop            keep the record current (every RECORD_INTERVAL_SECONDS, default 60)
//   node --import tsx scripts/purchase-record.ts sync            read every network up to now, once (also the first backfill)
//   node --import tsx scripts/purchase-record.ts sanctions        download the OFAC sanctions list now
//   node --import tsx scripts/purchase-record.ts status          rows per network and kind, last block read
//   node --import tsx scripts/purchase-record.ts wallet 0x...    points, holdings and history of one wallet
//   node --import tsx scripts/purchase-record.ts progress 0x...  levels, badges and streak of one wallet, as buyer and as creator
//   node --import tsx scripts/purchase-record.ts rebuild --yes   empty the record and read it again from the chain
import { sql } from "drizzle-orm";
import { createPostgresDb } from "@rb/db";
import { syncAll, clearRecord, type ChainSyncResult } from "../src/lib/purchase-record/sync.ts";
import { purchaseHistory, recordStatus, walletHoldings, walletPoints } from "../src/lib/purchase-record/read.ts";
import { buyerProgress, creatorProgress } from "../src/lib/purchase-record/progress.ts";
import { notifyOnce } from "../src/lib/notify.ts";
import { listStatus, refreshSanctions, REFRESH_MS } from "../src/lib/sanctions.ts";

const [cmd, ...args] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
const { db, client } = createPostgresDb(url);
const print = (x: unknown) => console.log(JSON.stringify(x, null, 2));
const line = (x: unknown) => console.log(JSON.stringify(x));

async function status() {
  const kinds = await db.execute(sql`select chain_id, kind, count(*)::int as events, coalesce(sum(amount), 0)::text as editions from edition_events group by 1, 2 order by 1, 2`);
  const held = await db.execute(sql`select chain_id, count(*)::int as rows, count(distinct wallet)::int as wallets, coalesce(sum(editions_held), 0)::text as held, coalesce(sum(editions_retired), 0)::text as retired, max(updated_at) as last_change from holdings group by 1 order by 1`);
  print({ status: await recordStatus(db), events: [...(kinds as unknown as unknown[])], holdings: [...(held as unknown as unknown[])] });
}

let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));

async function loop() {
  const every = Math.max(30, Number(process.env.RECORD_INTERVAL_SECONDS ?? 60)) * 1000;
  line({ at: new Date().toISOString(), msg: "purchase record job started", everySeconds: every / 1000 });
  let quietRuns = 0;
  while (!stopping) {
    // One run never takes longer than five intervals; what it has read by then is kept.
    const results = await syncAll(db, { deadline: Date.now() + every * 5 }).catch((e) => [{ error: String(e).slice(0, 300) } as Partial<ChainSyncResult>]);
    const notable = results.some((r) => r.error || (r.inserted ?? 0) > 0 || !r.caughtUp);
    quietRuns = notable ? 0 : quietRuns + 1;
    // A line when something happened, and one heartbeat an hour otherwise.
    if (notable || quietRuns % Math.max(1, Math.round(3_600_000 / every)) === 1) line({ at: new Date().toISOString(), results });
    for (let waited = 0; waited < every && !stopping; waited += 1000) await new Promise((r) => setTimeout(r, 1000));
  }
}

// Partner notices by email (partner-notifications): the same container, its own timer, so a slow chain read never holds mail.
// With MAIL_SMTP_HOST unset it only derives and keeps the outbox tidy; nothing is sent.
async function notifyLoop() {
  const asked = Number(process.env.NOTIFY_INTERVAL_SECONDS);
  const every = Math.max(15, Number.isFinite(asked) && asked > 0 ? asked : 30) * 1000;
  line({ at: new Date().toISOString(), msg: "partner notice job started", everySeconds: every / 1000, mail: Boolean(process.env.MAIL_SMTP_HOST?.trim()) });
  while (!stopping) {
    try {
      const r = await notifyOnce(db);
      if (r.derived.queued || r.sent.sent || r.sent.failed || r.sent.held || r.sent.retry) line({ at: new Date().toISOString(), notices: r });
    } catch (e) {
      line({ at: new Date().toISOString(), notices: { error: String(e).slice(0, 300) } });
    }
    for (let waited = 0; waited < every && !stopping; waited += 1000) await new Promise((r) => setTimeout(r, 1000));
  }
}

// The official US sanctions list (OFAC SDN file): downloaded when the stored one is older than 20 hours, tried again every
// hour after a failure. A failed or odd-looking download never replaces the last good list (lib/sanctions.ts).
async function sanctionsLoop() {
  line({ at: new Date().toISOString(), msg: "sanctions list job started" });
  while (!stopping) {
    try {
      const s = await listStatus(db);
      if (!s.loadedAt || Date.now() - s.loadedAt.getTime() > REFRESH_MS) {
        const r = await refreshSanctions(db);
        line({ at: new Date().toISOString(), sanctions: r });
      }
    } catch (e) {
      line({ at: new Date().toISOString(), sanctions: { error: String(e).slice(0, 300) } });
    }
    for (let waited = 0; waited < 3_600_000 && !stopping; waited += 1000) await new Promise((r) => setTimeout(r, 1000));
  }
}

try {
  if (cmd === "loop") {
    await Promise.all([loop(), notifyLoop(), sanctionsLoop()]);
  } else if (cmd === "sanctions") {
    print(await refreshSanctions(db));
    print(await listStatus(db));
  } else if (cmd === "sync") {
    const results = await syncAll(db);
    print(results);
    if (results.some((r) => r.error)) process.exitCode = 1;
  } else if (cmd === "status") {
    await status();
  } else if (cmd === "wallet" && args[0]) {
    print({
      points: await walletPoints(db, args[0]),
      holdings: await walletHoldings(db, args[0], { includeUnlisted: true }),
      history: await purchaseHistory(db, args[0], { includeUnlisted: true }),
    });
  } else if (cmd === "progress" && args[0]) {
    const b = await buyerProgress(db, args[0]);
    const c = await creatorProgress(db, args[0]);
    const short = (l: { area: string; points: number; level: number; name: string | null; toNext: number | null }) => ({ area: l.area, points: l.points, level: l.level, name: l.name, toNext: l.toNext });
    print({
      buyer: {
        levels: b.levels.map(short),
        areasOpened: b.areasOpened, trwiCount: b.trwiCount, editionsHeld: b.editionsHeld, editionsRetired: b.editionsRetired,
        badges: b.badges.filter((x) => x.earned).map((x) => [x.id, x.earnedAt]),
        impactBadges: b.impactBadges.filter((x) => x.earned).map((x) => x.name),
        units: b.units.map((u) => [u.noun, u.amount]),
        streak: { current: b.streak.current, longest: b.streak.longest },
        closest: b.closest && [b.closest.name, b.closest.have, b.closest.need],
      },
      creator: {
        levels: c.levels.map(short), verifiedImpacts: c.verifiedImpacts, buyers: c.buyers,
        badges: c.badges.filter((x) => x.earned).map((x) => [x.id, x.earnedAt]),
        listings: c.listings.map((l) => [l.title, l.sold, l.maxEditions]),
      },
    });
  } else if (cmd === "rebuild" && args.includes("--yes")) {
    await clearRecord(db);
    const results = await syncAll(db);
    print(results);
    if (results.some((r) => r.error)) process.exitCode = 1;
  } else {
    console.error("usage: purchase-record.ts loop | sync | status | wallet <address> | progress <address> | rebuild --yes");
    process.exitCode = 1;
  }
} finally {
  await client.end();
}
