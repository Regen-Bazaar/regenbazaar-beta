// One run of the watcher (every minute). Reads the chains, asks the site, sends Telegram messages, keeps its place in
// Worker storage. No keys, no transactions, nothing from our server's database.
import { CONFIG, type ChainConfig, type Env, type WatcherConfig } from "./config.ts";
import {
  OWN_TOPICS, ROLE_NAMES, SAFE_CHANGES, SELECTOR_SIGNATURE, TOPIC, addrOf, decimal, decodeCallScheduled, decodeReason, describeCall, numOf, soldAtApprovedPrice, word,
  type CallInfo, type Claim, type RawLog,
} from "./events.ts";
import { link, msg } from "./messages.ts";
import { balanceOf, blockNumber, blockTime, getLogs, readClaim, rpcUrls, type Fetch } from "./rpc.ts";
import { nameServers, siteListing, siteStatus } from "./site.ts";
import { loadState, saveState, type State } from "./state.ts";
import { chatIds, sendAll } from "./telegram.ts";

export interface Deps {
  fetch: Fetch;
  now: () => number; // ms
}

interface Ctx {
  env: Env;
  f: Fetch;
  cfg: WatcherConfig;
  state: State;
  nowSec: number;
  dirty: boolean;
  cursorMoved: boolean;
  lines: string[]; // facts for the daily message
  sentCount: number;
  errors: string[];
  dailyDue: boolean;
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const utc = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");
const txLink = (c: ChainConfig, tx: string) => link(`${c.explorer}/tx/${tx}`, short(tx));

/** Send to every approved chat; a chat that missed it is queued for a retry so no one is silently left out. */
async function deliver(ctx: Ctx, html: string): Promise<void> {
  const d = await sendAll(ctx.f, ctx.env, html);
  if (d.failed.length) {
    ctx.state.retry.push({ chats: d.failed, html, since: ctx.nowSec });
    ctx.dirty = true;
  }
}

async function retryMissed(ctx: Ctx): Promise<void> {
  const keep: typeof ctx.state.retry = [];
  for (const r of ctx.state.retry) {
    if (ctx.nowSec - r.since > 6 * 3600) continue; // give up quietly; the daily message shows a chat that keeps failing
    try {
      const d = await sendAll(ctx.f, ctx.env, r.html, r.ackId && ctx.state.alerts[r.ackId] ? r.ackId : undefined, r.chats);
      if (d.failed.length) keep.push({ ...r, chats: d.failed });
    } catch {
      keep.push(r);
    }
  }
  if (keep.length !== ctx.state.retry.length || keep.some((k, i) => k.chats.length !== ctx.state.retry[i]?.chats.length)) ctx.dirty = true;
  ctx.state.retry = keep;
}

async function notify(ctx: Ctx, key: string, html: string): Promise<void> {
  if (ctx.state.sent[key]) return;
  await deliver(ctx, html);
  ctx.state.sent[key] = ctx.nowSec;
  ctx.dirty = true;
  ctx.sentCount++;
}

async function alertId(key: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(d).slice(0, 5)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A message that repeats until an approved chat presses the button. */
async function openAlert(ctx: Ctx, key: string, html: string, every?: number): Promise<void> {
  const id = await alertId(key);
  if (ctx.state.alerts[id] || ctx.state.sent[key]) return;
  const sent = await sendAll(ctx.f, ctx.env, html, id);
  ctx.state.alerts[id] = { key, html, chats: sent.map((s) => ({ chat: s.chat, messageId: s.messageId })), lastSent: ctx.nowSec, count: 1, ...(every ? { every } : {}) };
  if (sent.failed.length) ctx.state.retry.push({ chats: sent.failed, html, since: ctx.nowSec, ackId: id });
  ctx.state.sent[key] = ctx.nowSec;
  ctx.dirty = true;
  ctx.sentCount++;
}

async function repeatAlerts(ctx: Ctx): Promise<void> {
  for (const [id, a] of Object.entries(ctx.state.alerts)) {
    const ack = await ctx.env.STATE.get(`ack:${id}`);
    if (ack) {
      delete ctx.state.alerts[id];
      ctx.dirty = true;
      await ctx.env.STATE.delete(`ack:${id}`);
      continue;
    }
    if (ctx.nowSec - a.lastSent < (a.every ?? ctx.cfg.repeatSec)) continue;
    const sent = await sendAll(ctx.f, ctx.env, `${a.html}\n🔁 ×${a.count + 1}`, id);
    a.chats = sent.map((s) => ({ chat: s.chat, messageId: s.messageId }));
    a.lastSent = ctx.nowSec;
    a.count++;
    ctx.dirty = true;
    ctx.sentCount++;
  }
}

/** Down after `threshold` bad checks in a row, up again on the first good one; each change is one message. */
async function track(ctx: Ctx, name: string, bad: boolean, threshold: number, onDown: () => Promise<void>, onUp: () => Promise<void>): Promise<void> {
  const h = (ctx.state.health[name] ??= { bad: 0, down: false });
  if (bad) {
    if (h.down) return;
    h.bad++;
    if (h.bad >= threshold) {
      await onDown(); // flagged down only once the message has gone out
      h.down = true;
    }
    ctx.dirty = true;
  } else {
    if (h.down) {
      await onUp();
      h.down = false;
      h.bad = 0;
      ctx.dirty = true;
    } else if (h.bad) {
      h.bad = 0;
      ctx.dirty = true;
    }
  }
}

// ---------- chain scan ----------

async function handleLog(ctx: Ctx, c: ChainConfig, log: RawLog, names: Map<string, string>, pin: number): Promise<void> {
  const lang = ctx.cfg.lang;
  const t0 = log.topics[0]?.toLowerCase();
  const key = `${c.chainId}:${log.transactionHash}:${parseInt(log.logIndex, 16)}`;
  const tx = txLink(c, log.transactionHash);
  const contract = names.get(log.address.toLowerCase()) ?? short(log.address);
  const base = { chain: c.name, _tx: tx, contract };
  const block = parseInt(log.blockNumber, 16);

  if (t0 === TOPIC.Attested) {
    const uid = word(log.data, 0).toLowerCase();
    if (log.topics[3]?.toLowerCase() !== c.schemaUID.toLowerCase()) return;
    const pk = `${c.chainId}:${uid}`;
    if (!ctx.state.pending[pk] && !ctx.state.sent[`impact:${pk}`]) {
      ctx.state.pending[pk] = { chainId: c.chainId, uid, tx: log.transactionHash, seenAt: ctx.nowSec };
      ctx.dirty = true;
    }
    return;
  }
  if (t0 === TOPIC.Sold) {
    await checkSale(ctx, c, log, key, pin);
  } else if (t0 && SAFE_CHANGES[t0]) {
    const value = log.topics[1] ?? word(log.data, 0);
    await notify(ctx, key, msg(lang, "safeChanged", { ...base, what: SAFE_CHANGES[t0], value: t0 === TOPIC.ChangedThreshold ? numOf(value).toString() : addrOf(value) }));
  } else if (t0 === TOPIC.Paused || t0 === TOPIC.Unpaused) {
    await notify(ctx, key, msg(lang, t0 === TOPIC.Paused ? "paused" : "unpaused", { ...base, by: short(addrOf(word(log.data, 0))) }));
  } else if (t0 === TOPIC.RoleGranted || t0 === TOPIC.RoleRevoked) {
    const role = ROLE_NAMES[log.topics[1].toLowerCase()] ?? short(log.topics[1]);
    await notify(ctx, key, msg(lang, t0 === TOPIC.RoleGranted ? "roleGranted" : "roleRevoked", {
      ...base, role, account: short(addrOf(log.topics[2])), by: short(addrOf(log.topics[3])),
    }));
  } else if (t0 === TOPIC.CallScheduled) {
    const s = decodeCallScheduled(log);
    if (!s) return;
    const bt = await blockTime(ctx.f, ctx.env, c, block, pin);
    const what = describe(s.call);
    await notify(ctx, key, msg(lang, "scheduled", { ...base, what, target: names.get(s.target) ?? short(s.target), ready: utc(bt + Number(s.delay)), id: short(s.id) }));
  } else if (t0 === TOPIC.CallExecuted) {
    const d = log.data;
    if (d.length < 2 + 64 * 4) return;
    const offset = Number(numOf(word(d, 2))) / 32;
    const len = Number(numOf(word(d, offset)));
    const calldata = len >= 4 ? "0x" + d.slice(2 + 64 * (offset + 1), 2 + 64 * (offset + 1) + Math.min(len, 128) * 2) : "0x";
    const target = addrOf(word(d, 0));
    await notify(ctx, key, msg(lang, "executed", { ...base, what: describe(describeCall(calldata)), target: names.get(target) ?? short(target), id: short(log.topics[1]) }));
  } else if (t0 === TOPIC.Cancelled) {
    await notify(ctx, key, msg(lang, "cancelled", { ...base, id: short(log.topics[1]) }));
  } else if (t0 === TOPIC.MinDelayChange) {
    await notify(ctx, key, msg(lang, "minDelay", { ...base, old: numOf(word(log.data, 0)).toString(), new: numOf(word(log.data, 1)).toString() }));
  } else if (t0 === TOPIC.ImpactWithdrawn) {
    await notify(ctx, key, msg(lang, "withdrawn", { ...base, uid: log.topics[1], by: short(addrOf(log.topics[3])), reason: decodeReason(log.data) || "—" }));
  } else if (t0 === TOPIC.ImpactReinstated) {
    await notify(ctx, key, msg(lang, "reinstated", { ...base, uid: log.topics[1], by: short(addrOf(log.topics[3])) }));
  } else if (t0 === TOPIC.Upgraded) {
    await notify(ctx, key, msg(lang, "upgraded", { ...base, impl: short(addrOf(log.topics[1])) }));
  } else if (t0 === TOPIC.FeeRecipientUpdated) {
    await notify(ctx, key, msg(lang, "feeRecipient", { ...base, account: short(addrOf(word(log.data, 0))) }));
  } else if (t0 === TOPIC.CurrencyAllowed) {
    await notify(ctx, key, msg(lang, "currency", {
      ...base, coin: short(addrOf(log.topics[1])), state: numOf(word(log.data, 0)) ? (lang === "ru" ? "разрешена" : "allowed") : (lang === "ru" ? "запрещена" : "removed"),
    }));
  }
}

/** Generation 5 only: earlier records hold no minimum price to compare with. */
async function checkSale(ctx: Ctx, c: ChainConfig, log: RawLog, key: string, pin: number): Promise<void> {
  const uid = log.topics[1]?.toLowerCase();
  if (!uid || log.data.length < 2 + 64 * 3) return;
  const claim = await readClaim(ctx.f, ctx.env, c, uid, pin);
  if (!claim?.sale) return;
  const amount = numOf(word(log.data, 0));
  const total = numOf(word(log.data, 2));
  const decimals = c.coinDecimals?.[addrOf(word(log.data, 1))] ?? 6;
  if (soldAtApprovedPrice(total, amount, decimals, claim.sale.minPriceUsd)) return;
  await openAlert(ctx, `price:${key}`, msg(ctx.cfg.lang, "soldPrice", {
    chain: c.name, _tx: txLink(c, log.transactionHash), uid, n: amount, paid: decimal(total, decimals),
    min: decimal(claim.sale.minPriceUsd, 6), expected: decimal(2n * claim.sale.minPriceUsd, 6),
  }));
}

function describe(call: CallInfo): string {
  const name = SELECTOR_SIGNATURE[call.selector] ?? call.selector;
  const a = call.args;
  const parts = [a.role, a.account && short(a.account), a.address && short(a.address), a.flag === undefined ? "" : String(a.flag)].filter(Boolean);
  return parts.length ? `${name} [${parts.join(", ")}]` : name;
}

/**
 * One node answers the head and every log request of an attempt, so a node that is a few blocks behind can never be
 * asked for blocks past what it knows. If it fails, the next node starts the same range again from the saved cursor.
 */
async function scanChain(ctx: Ctx, c: ChainConfig): Promise<void> {
  const nodes = rpcUrls(ctx.env, c).length || 1;
  let last: Error = new Error("node: none configured");
  for (let pin = 0; pin < nodes; pin++) {
    try {
      await scanOn(ctx, c, pin);
      return;
    } catch (e) {
      if (!(e as Error).message.startsWith("node")) throw e; // Telegram or our own errors are not a reason to switch nodes
      last = e as Error;
    }
  }
  throw last;
}

async function scanOn(ctx: Ctx, c: ChainConfig, pin: number): Promise<void> {
  const head = await blockNumber(ctx.f, ctx.env, c, pin);
  const safe = head - c.confirmations;
  const id = String(c.chainId);
  let cursor = ctx.state.cursors[id];
  if (cursor === undefined) {
    let start = safe;
    try {
      const o = ctx.env.START_BLOCKS ? JSON.parse(ctx.env.START_BLOCKS) : {};
      if (Number.isInteger(o[id]) && o[id] > 0) start = Math.min(o[id], safe);
    } catch { /* a bad override means "start now" */ }
    cursor = start - 1;
  }
  ctx.lines.push(`${c.name}: head ${head}, read to ${Math.min(cursor, safe)}`);
  const names = new Map(c.contracts.map((x) => [x.address.toLowerCase(), x.name]));
  const addresses = c.contracts.map((x) => x.address);
  for (let i = 0; i < c.maxChunks && cursor < safe; i++) {
    const from = cursor + 1;
    const to = Math.min(safe, from + c.maxRange - 1);
    const range = { fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16) };
    const own = await getLogs(ctx.f, ctx.env, c, { ...range, address: addresses, topics: [OWN_TOPICS] }, pin);
    const eas = await getLogs(ctx.f, ctx.env, c, { ...range, address: c.eas, topics: [TOPIC.Attested, null, null, c.schemaUID] }, pin);
    const logs = [...own, ...eas].sort((a, b) => parseInt(a.blockNumber, 16) - parseInt(b.blockNumber, 16) || parseInt(a.logIndex, 16) - parseInt(b.logIndex, 16));
    for (const log of logs) await handleLog(ctx, c, log, names, pin);
    cursor = to;
    ctx.state.cursors[id] = cursor;
    ctx.cursorMoved = true;
    if (logs.length) ctx.dirty = true;
  }
  // Still behind after this run's chunks: save the place now, or the next run would read the same blocks again.
  if (cursor < safe) ctx.dirty = true;
}

// ---------- new impact records ----------

/** The facts a person compares with what was approved. They come from the chain: a stolen server can say anything. */
function facts(ctx: Ctx, claim: Claim | null): string {
  const lang = ctx.cfg.lang;
  if (!claim) return msg(lang, "factsNone");
  return msg(lang, "facts", {
    creator: claim.creator, iv: decimal(claim.impactValue, 18), proof: claim.proofLevel,
    _sale: claim.sale ? msg(lang, "factsSale", { n: claim.sale.maxEditions, min: decimal(claim.sale.minPriceUsd, 6) }) : "",
    _partner: claim.partner ? msg(lang, "factsPartner", { partner: claim.partner }) : "",
  });
}

async function processPending(ctx: Ctx): Promise<void> {
  const lang = ctx.cfg.lang;
  let asked = 0;
  for (const [pk, p] of Object.entries(ctx.state.pending)) {
    const c = ctx.cfg.chains.find((x) => x.chainId === p.chainId);
    const age = ctx.nowSec - p.seenAt;
    if (!c || age > 48 * 3600) {
      // Too old to be a short gap: say once that it was never checked, then stop asking.
      if (c && !p.unchecked) await notify(ctx, `impact-unchecked:${pk}`, msg(lang, "impactUnchecked", { chain: c.name, _tx: txLink(c, p.tx) }));
      delete ctx.state.pending[pk];
      ctx.dirty = true;
      continue;
    }
    if (asked++ >= 10) break;
    const r = await siteListing(ctx.f, ctx.cfg.site, p.chainId, p.uid);
    const tx = txLink(c, p.tx);
    if (!r.ok) {
      if (age >= ctx.cfg.graceSec && !p.unchecked) {
        await notify(ctx, `impact-unchecked:${pk}`, msg(lang, "impactUnchecked", { chain: c.name, _tx: tx }));
        p.unchecked = true;
        ctx.dirty = true;
      }
      continue;
    }
    if (r.listed) {
      let claim: Claim | null = null;
      try {
        claim = await readClaim(ctx.f, ctx.env, c, p.uid);
      } catch {
        if (age < ctx.cfg.graceSec) continue; // no node answers now: try again before sending it without the facts
      }
      const site = r.submissionId ? link(`${ctx.cfg.site}/submission/${r.submissionId}`, "impact page") : link(ctx.cfg.site, "site");
      await openAlert(ctx, `impact:${pk}`, msg(lang, "impactListed", { chain: c.name, _tx: tx, _site: site, _facts: facts(ctx, claim), hours: ctx.cfg.confirmSec / 3600, _onSale: r.onSaleFrom ? (lang === "ru" ? `В продаже с ${r.onSaleFrom} UTC.` : `On sale from ${r.onSaleFrom} UTC.`) : "" }), ctx.cfg.confirmSec);
    } else if (age < ctx.cfg.graceSec) {
      continue; // the site writes the listing right after the record: give it a few minutes
    } else if (r.siteMade) {
      // A repeated approval reuses this record without a new chain event: keep watching, so the confirmation still comes.
      await notify(ctx, `impact-nolisting:${pk}`, msg(lang, "impactNoListing", { chain: c.name, _tx: tx }));
      if (!p.unchecked) {
        p.unchecked = true; // already told: no "never checked" message when it is finally dropped
        ctx.dirty = true;
      }
      continue;
    } else {
      await openAlert(ctx, `impact:${pk}`, msg(lang, "forged", { chain: c.name, _tx: tx, uid: p.uid }));
    }
    delete ctx.state.pending[pk];
    ctx.dirty = true;
  }
}

// ---------- health ----------

async function healthChecks(ctx: Ctx): Promise<void> {
  const lang = ctx.cfg.lang;
  const minute = Math.floor(ctx.nowSec / 60);
  const st = await siteStatus(ctx.f, ctx.cfg.site);
  const why = st.ok ? "" : st.why;
  await track(ctx, "site", !st.ok, ctx.cfg.siteFailsBeforeAlert,
    () => notifyNow(ctx, msg(lang, "siteDown", { n: ctx.cfg.siteFailsBeforeAlert, site: ctx.cfg.site, why })),
    () => notifyNow(ctx, msg(lang, "siteUp")));
  ctx.lines.push(`site: ${st.ok ? "ok" : "NOT ANSWERING (" + why + ")"}`);

  if (st.ok) {
    for (const c of ctx.cfg.chains.filter((x) => x.recorder)) {
      const age = st.status.recorder.find((r) => r.chainId === c.chainId)?.ageSec ?? null;
      const bad = age === null || age > ctx.cfg.recorderMaxAgeSec;
      const mins = age === null ? "?" : String(Math.round(age / 60));
      await track(ctx, `recorder:${c.chainId}`, bad, 1,
        () => notifyNow(ctx, msg(lang, "recorderDown", { chain: c.name, mins })),
        () => notifyNow(ctx, msg(lang, "recorderUp", { chain: c.name })));
      ctx.lines.push(`recorder ${c.name}: ${age === null ? "no reading" : mins + " min ago"}`);
    }
  }

  if (minute % 5 === 0 || ctx.dailyDue) {
    for (const c of ctx.cfg.chains) {
      for (const w of c.gasWallets) {
        let bal: bigint;
        try {
          bal = await balanceOf(ctx.f, ctx.env, c, w.address);
        } catch {
          continue;
        }
        const min = BigInt(w.minWei);
        const fmt = (v: bigint) => (Number(v / 10n ** 12n) / 1e6).toFixed(4);
        await track(ctx, `gas:${c.chainId}:${w.address}`, bal < min, 1,
          () => notifyNow(ctx, msg(lang, "gasLow", { chain: c.name, wallet: w.name, addr: short(w.address), bal: fmt(bal), min: fmt(min) })),
          () => notifyNow(ctx, msg(lang, "gasOk", { chain: c.name, wallet: w.name })));
        ctx.lines.push(`gas ${w.name}: ${fmt(bal)}`);
      }
    }
  }

  if (minute % 10 === 0 || ctx.dailyDue) {
    const ns = await nameServers(ctx.f, ctx.cfg.nameServers.domain);
    if (ns) {
      const want = [...ctx.cfg.nameServers.expected].sort();
      const bad = ns.join(",") !== want.join(",");
      await track(ctx, "ns", bad, 2,
        () => notifyNow(ctx, msg(lang, "nsBad", { domain: ctx.cfg.nameServers.domain, now: ns.join(", "), expected: want.join(", ") })),
        () => notifyNow(ctx, msg(lang, "nsOk", { domain: ctx.cfg.nameServers.domain })));
      ctx.lines.push(`name servers: ${bad ? "CHANGED" : "ok"}`);
    }
  }
}

async function notifyNow(ctx: Ctx, html: string): Promise<void> {
  await deliver(ctx, html);
  ctx.sentCount++;
}

async function dailyAlive(ctx: Ctx): Promise<void> {
  const d = new Date(ctx.nowSec * 1000);
  const today = d.toISOString().slice(0, 10);
  if (d.getUTCHours() < ctx.cfg.dailyHourUtc || ctx.state.lastAliveDay === today) return;
  const alerts = Object.values(ctx.state.alerts);
  const down = Object.entries(ctx.state.health).filter(([, h]) => h.down).map(([k]) => k);
  // Paul (18.12.2026): no daily message when all is well; a reminder only while something is still wrong.
  if (!alerts.length && !down.length && !ctx.state.retry.length) {
    ctx.state.lastAliveDay = today;
    ctx.dirty = true;
    return;
  }
  const red = alerts.filter((a) => !a.every).length;
  const lines = [...ctx.lines, ...(down.length ? [`still failing: ${down.join(", ")}`] : []), `open red alerts: ${red}`, `records nobody confirmed: ${alerts.length - red}`, `waiting for a listing: ${Object.keys(ctx.state.pending).length}`];
  if (ctx.state.retry.length) lines.push(`messages a chat has not received yet: ${ctx.state.retry.length}`);
  await deliver(ctx, msg(ctx.cfg.lang, "daily", { lines: lines.join("\n") }));
  ctx.state.lastAliveDay = today; // only after it went out: a failed send is tried again next run
  ctx.dirty = true;
  ctx.sentCount++;
}

// ---------- entry ----------

export interface RunReport {
  sent: number;
  errors: string[];
  saved: boolean;
}

export async function runOnce(env: Env, deps: Deps, cfg: WatcherConfig = CONFIG): Promise<RunReport> {
  const state = await loadState(env);
  const ctx: Ctx = { env, f: deps.fetch, cfg, state, nowSec: Math.floor(deps.now() / 1000), dirty: false, cursorMoved: false, lines: [], sentCount: 0, errors: [], dailyDue: false };
  {
    const d = new Date(ctx.nowSec * 1000);
    ctx.dailyDue = d.getUTCHours() >= cfg.dailyHourUtc && state.lastAliveDay !== d.toISOString().slice(0, 10);
  }
  if (!chatIds(env).length || !env.TELEGRAM_BOT_TOKEN) {
    return { sent: 0, errors: ["telegram is not configured"], saved: false };
  }
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      ctx.errors.push(`${name}: ${(e as Error).message}`);
    }
  };

  for (const c of cfg.chains) {
    const fail = { msg: "" };
    await step(`scan ${c.name}`, async () => {
      try {
        await scanChain(ctx, c);
      } catch (e) {
        fail.msg = (e as Error).message;
        throw e;
      }
    });
    await step(`rpc health ${c.name}`, () =>
      track(ctx, `rpc:${c.chainId}`, fail.msg.startsWith("node"), 5,
        () => notifyNow(ctx, msg(cfg.lang, "rpcDown", { chain: c.name, n: 5, why: fail.msg })),
        () => notifyNow(ctx, msg(cfg.lang, "rpcUp", { chain: c.name }))));
  }
  await step("pending", () => processPending(ctx));
  await step("alerts", () => repeatAlerts(ctx));
  await step("retry", () => retryMissed(ctx));
  await step("health", () => healthChecks(ctx));
  await step("daily", () => dailyAlive(ctx));

  let saved = false;
  if (ctx.dirty || (ctx.cursorMoved && ctx.nowSec - state.lastFlush > 600)) {
    await saveState(env, state, ctx.nowSec);
    saved = true;
  }
  // The server's uptime check reads GET /alive: the later of the state's lastFlush and "beat". A run that reached the
  // end and saved nothing for 10 minutes writes "beat", so quiet hours cost almost no extra writes (free plan).
  if (!saved) {
    await step("beat", async () => {
      if (ctx.nowSec - Math.max(state.lastFlush, Number((await env.STATE.get("beat")) ?? 0)) >= 600) await env.STATE.put("beat", String(ctx.nowSec));
    });
  }
  if (ctx.errors.length) console.error("run errors:", ctx.errors.join(" | ").slice(0, 600));
  return { sent: ctx.sentCount, errors: ctx.errors, saved };
}
