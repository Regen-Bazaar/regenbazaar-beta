import assert from "node:assert/strict";
import { test } from "node:test";
import { ADDR, ANASTASIA, attestation, CHAIN, EV, FakeKV, PAUL, SALE, TIMELOCK, TOKEN, TOKEN_SECRET, World, cfg, grantCall, hash, mkEnv, mkLog } from "./helpers.ts";
import { runOnce } from "../src/run.ts";
import { handleTelegram } from "../src/webhook.ts";

const UID = hash("impact-1");
const attested = (uid = UID, block = 995, li = 0) =>
  mkLog(CHAIN.eas, EV.Attested, { recipient: ADDR(1), attester: ADDR(2), uid, schemaUID: CHAIN.schemaUID }, block, li);
const run = (w: World, env: ReturnType<typeof mkEnv>) => runOnce(env, w.deps(), cfg);
const hook = (w: World, env: ReturnType<typeof mkEnv>, cb: unknown, secret = "hook-secret") =>
  handleTelegram(new Request("https://w.test/telegram", { method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body: JSON.stringify({ callback_query: cb }) }), env, w.deps());
const state = (env: ReturnType<typeof mkEnv>) => JSON.parse(env.STATE.m.get("state") ?? "{}");

test("a new record the site lists: one message with the impact link, no forged alert", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(attested());
  w.listings.set(UID.toLowerCase(), { listed: true, siteMade: true, submissionId: "11111111-2222-3333-4444-555555555555", onSaleFrom: "2027-01-16T03:00:00Z" });
  await run(w, env);
  const t = w.textsTo(PAUL);
  assert.equal(t.length, 1);
  assert.match(t[0], /Новая запись об эффекте/);
  assert.match(t[0], /https:\/\/site\.test\/submission\/11111111-2222-3333-4444-555555555555/);
  assert.match(t[0], /2027-01-16 03:00/);
  assert.equal(w.textsTo(ANASTASIA).length, 1);
  assert.ok(!t[0].includes("ПОДДЕЛКУ"));
});

test("a record the site has not listed yet is not called forged inside the grace time; it is listed later", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(attested());
  await run(w, env);
  assert.equal(w.sends.length, 0);
  w.advance(120, 5);
  w.listings.set(UID.toLowerCase(), { listed: true, siteMade: true, submissionId: "11111111-2222-3333-4444-555555555555" });
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 1);
  assert.match(w.textsTo(PAUL)[0], /Сайт её знает/);
  assert.ok(!w.texts().some((x) => x.includes("ПОДДЕЛКУ")));
});

test("a record without a listing after the grace time is forged: repeats until confirmed, then stops", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(attested());
  await run(w, env);
  w.advance(310, 5);
  await run(w, env);
  const first = w.sends.filter((s) => s.text.includes("ПОХОЖЕ НА ПОДДЕЛКУ"));
  assert.equal(first.length, 2); // both chats
  assert.match(first[0].text, /Страж должен поставить паузу/);
  assert.ok(JSON.stringify(first[0].markup).includes("ack:"));
  const id = /ack:([0-9a-f]{10})/.exec(JSON.stringify(first[0].markup))![1];
  // no repeat before the interval
  w.advance(60, 1);
  await run(w, env);
  assert.equal(w.sends.filter((s) => s.text.includes("ПОХОЖЕ НА ПОДДЕЛКУ")).length, 2);
  // repeats after it
  w.advance(300, 5);
  await run(w, env);
  assert.equal(w.sends.filter((s) => s.text.includes("ПОХОЖЕ НА ПОДДЕЛКУ")).length, 4);
  // an approved chat confirms through the webhook
  const res = await hook(w, env, { id: "cb1", from: { id: 111, first_name: "Paul" }, data: `ack:${id}`, message: { message_id: 101, chat: { id: 111 } } });
  assert.equal(res.status, 200);
  w.advance(400, 5);
  await run(w, env);
  assert.equal(w.sends.filter((s) => s.text.includes("ПОХОЖЕ НА ПОДДЕЛКУ")).length, 4, "no repeat after the confirmation");
  assert.equal(Object.keys(state(env).alerts).length, 0);
});

test("only the two approved chats can confirm; a wrong webhook secret is refused", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(attested());
  await run(w, env);
  w.advance(310, 5);
  await run(w, env);
  const id = /ack:([0-9a-f]{10})/.exec(JSON.stringify(w.sends.find((s) => s.markup)!.markup))![1];
  assert.equal((await hook(w, env, { id: "x", from: { id: 111 }, data: `ack:${id}`, message: { message_id: 1, chat: { id: 111 } } }, "wrong")).status, 401);
  await hook(w, env, { id: "x", from: { id: 999, first_name: "Eve" }, data: `ack:${id}`, message: { message_id: 1, chat: { id: 999 } } });
  await hook(w, env, { id: "x", from: { id: 999, first_name: "Eve" }, data: `ack:${id}`, message: { message_id: 1, chat: { id: 111 } } }); // stranger pressing in a real chat
  await hook(w, env, { id: "x", from: { id: 111 }, data: `ack:${id}`, message: { message_id: 1, chat: { id: 999 } } });
  assert.equal(env.STATE.m.has(`ack:${id}`), false);
  await hook(w, env, { id: "x", from: { id: 222, first_name: "Anastasia" }, data: `ack:${id}`, message: { message_id: 1, chat: { id: 222 } } });
  assert.equal(env.STATE.m.has(`ack:${id}`), true);
});

test("site made the record but did not list it: warning, not a forged alert", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(attested());
  w.listings.set(UID.toLowerCase(), { listed: false, siteMade: true });
  await run(w, env);
  w.advance(310, 5);
  await run(w, env);
  assert.match(w.textsTo(PAUL)[0], /листинга нет/);
  assert.ok(!w.texts().some((x) => x.includes("ПОДДЕЛКУ")));
  // the approval is repeated and reuses the record: the confirmation request still comes, the warning does not repeat
  w.advance(600, 10);
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 1);
  w.listings.set(UID.toLowerCase(), { listed: true, siteMade: true });
  w.advance(60, 1);
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 2);
  assert.match(w.textsTo(PAUL)[1], /подтвердите/);
});

test("site unreachable: the alert still goes out and says the listing could not be checked; later it resolves", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(attested());
  w.site = "down";
  await run(w, env);
  w.advance(310, 5);
  await run(w, env);
  assert.ok(w.textsTo(PAUL).some((x) => /листинг проверить не удалось/.test(x)));
  assert.ok(!w.texts().some((x) => x.includes("ПОДДЕЛКУ")), "an unreachable site is not proof of forgery");
  w.site = "ok"; // reachable again, still no listing, not made by the site
  w.advance(60, 1);
  await run(w, env);
  assert.ok(w.texts().some((x) => x.includes("ПОХОЖЕ НА ПОДДЕЛКУ")));
});

test("pause, unpause, role changes, withdrawn and reinstated each reach Telegram", async () => {
  const w = new World();
  const env = mkEnv();
  const role = hash("GUARDIAN_ROLE");
  w.logs.push(
    mkLog(TOKEN, EV.Paused, { account: ADDR(7) }, 991, 0),
    mkLog(SALE, EV.Unpaused, { account: ADDR(8) }, 992, 0),
    mkLog(TOKEN, EV.RoleGranted, { role, account: ADDR(9), sender: ADDR(3) }, 993, 0),
    mkLog(TOKEN, EV.RoleRevoked, { role, account: ADDR(9), sender: ADDR(3) }, 993, 1),
    mkLog(TOKEN, EV.ImpactWithdrawn, { easUID: UID, tokenId: 0n, by: ADDR(4), reasonURI: "false <b>claim</b> & \"quotes\"" }, 994, 0),
    mkLog(TOKEN, EV.ImpactReinstated, { easUID: UID, tokenId: 0n, by: ADDR(4) }, 995, 0),
  );
  await run(w, env);
  const t = w.textsTo(PAUL).join("\n");
  assert.match(t, /ПАУЗА/);
  assert.match(t, /tRWI поставлен на паузу/);
  assert.match(t, /Пауза снята/);
  assert.match(t, /Роль выдана[^\n]*GUARDIAN_ROLE/);
  assert.match(t, /Роль отозвана/);
  assert.match(t, /Запись отозвана/);
  assert.match(t, /Запись возвращена/);
  assert.equal(w.textsTo(PAUL).length, 6);
});

test("text from the chain is escaped before it goes to Telegram", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(mkLog(TOKEN, EV.ImpactWithdrawn, { easUID: UID, tokenId: 0n, by: ADDR(4), reasonURI: "<script>alert(1)</script> <a href=\"x\">&" }, 994, 0));
  await run(w, env);
  const t = w.textsTo(PAUL)[0];
  assert.ok(!t.includes("<script>"));
  assert.ok(t.includes("&lt;script&gt;"));
  assert.ok(!/<a href="x">/.test(t));
});

test("a change waiting in the timelock is announced with what it does and when it can be run", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(
    mkLog(TIMELOCK, EV.CallScheduled, { id: hash("op1"), index: 0n, target: TOKEN, value: 0n, data: grantCall(hash("WITHDRAWER_ROLE"), ADDR(0xabc)), predecessor: "0x" + "0".repeat(64), delay: 172800n }, 996, 0),
  );
  await run(w, env);
  const t = w.textsTo(PAUL)[0];
  assert.match(t, /ждёт в таймлоке/);
  assert.match(t, /grantRole\(bytes32,address\) \[WITHDRAWER_ROLE/);
  assert.match(t, /tRWI/);
  // ready = block time + 172800 s: 1799982000 + 172800 = 2027-01-17 03:00 UTC
  assert.match(t, /2027-01-17 03:00 UTC/);
  w.logs.push(mkLog(TIMELOCK, EV.Cancelled, { id: hash("op1") }, 1000, 0));
  w.advance(10, 3);
  await run(w, env);
  assert.match(w.textsTo(PAUL)[1], /отменено/);
});

test("a stopped recorder, a silent site, low gas and changed name servers are each reported once and clear again", async () => {
  const w = new World();
  const env = mkEnv();
  await run(w, env);
  assert.equal(w.sends.length, 0, "healthy: nothing sent");
  // recorder
  w.recorderAge = 3600;
  w.advance(60, 1);
  await run(w, env);
  assert.match(w.textsTo(PAUL).at(-1)!, /Рекордер остановлен/);
  w.advance(60, 1);
  await run(w, env);
  assert.equal(w.textsTo(PAUL).filter((x) => /Рекордер остановлен/.test(x)).length, 1, "no repeat");
  w.recorderAge = 20;
  w.advance(60, 1);
  await run(w, env);
  assert.match(w.textsTo(PAUL).at(-1)!, /Рекордер снова читает/);
  // site: three misses in a row
  w.site = "down";
  for (let i = 0; i < 3; i++) { w.advance(60, 1); await run(w, env); }
  assert.equal(w.textsTo(PAUL).filter((x) => /Сайт не отвечает/.test(x)).length, 1);
  w.site = "ok";
  w.advance(60, 1);
  await run(w, env);
  assert.match(w.textsTo(PAUL).at(-1)!, /Сайт снова отвечает/);
  // gas (checked every 5th minute) and name servers (every 10th)
  w.balances.set(cfg.chains[0].gasWallets[1].address.toLowerCase(), 1000n);
  w.ns = ["evil.ns.example."];
  let gas = false, ns = false;
  for (let i = 0; i < 25 && !(gas && ns); i++) {
    w.advance(60, 1);
    await run(w, env);
    gas = w.texts().some((x) => /Мало газа[^\n]*attester/.test(x));
    ns = w.texts().some((x) => /Сменились серверы имён/.test(x));
  }
  assert.ok(gas, "low gas reported");
  assert.ok(ns, "name servers reported");
});

test("one failing node: the second takes over, nothing is lost; both failing: the cursor stays and the events come later", async () => {
  const w = new World();
  const env = mkEnv();
  w.node["https://rpc1.test"] = "fail";
  w.logs.push(mkLog(TOKEN, EV.Paused, { account: ADDR(7) }, 993, 0));
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 1, "read through the second node");
  // both nodes down while a new event happens
  w.node["https://rpc2.test"] = "fail";
  w.advance(60, 10);
  w.logs.push(mkLog(SALE, EV.Paused, { account: ADDR(7) }, 1005, 0));
  const r = await run(w, env);
  assert.ok(r.errors.some((e) => /node/.test(e)));
  assert.equal(w.textsTo(PAUL).length, 1);
  // back up: the event is found, and the earlier one is not sent twice
  w.node["https://rpc1.test"] = "ok";
  w.node["https://rpc2.test"] = "ok";
  w.advance(60, 5);
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 2);
});

test("a node on the wrong chain is skipped", async () => {
  const w = new World();
  const env = mkEnv();
  w.node["https://rpc1.test"] = "wrongchain";
  w.logs.push(mkLog(TOKEN, EV.Paused, { account: ADDR(7) }, 993, 0));
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 1);
  assert.ok(w.calls.some((u) => new URL(u).origin === "https://rpc2.test"));
});

test("after a missed stretch the range per request is capped and catching up takes several runs without losing events", async () => {
  const w = new World();
  const env = mkEnv();
  await run(w, env); // starts at 990
  w.logs.push(mkLog(TOKEN, EV.Paused, { account: ADDR(7) }, 1100, 0), mkLog(TOKEN, EV.Unpaused, { account: ADDR(7) }, 1400, 0));
  w.advance(3600, 600); // head 1600: 600 blocks missed, maxRange 100, 3 chunks per run
  w.logRequests = [];
  await run(w, env);
  assert.ok(w.logRequests.every((r) => r.to - r.from + 1 <= 100), "range cap");
  assert.ok(w.logRequests.length <= 6);
  for (let i = 0; i < 4; i++) { w.advance(60, 1); await run(w, env); }
  assert.equal(w.textsTo(PAUL).length, 2);
});

test("re-reading blocks (a lost cursor write) does not repeat a message", async () => {
  const w = new World();
  const kv = new FakeKV();
  const env = mkEnv(kv);
  w.logs.push(mkLog(TOKEN, EV.Paused, { account: ADDR(7) }, 993, 0));
  await run(w, env);
  const s = state(env);
  s.cursors[String(CHAIN.chainId)] = 985; // as if the cursor had not been saved
  kv.m.set("state", JSON.stringify(s));
  w.advance(60, 1);
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 1);
});

test("Telegram down: the event is kept and sent on a later run, once", async () => {
  const w = new World();
  const env = mkEnv();
  w.telegram = "fail";
  w.logs.push(mkLog(TOKEN, EV.Paused, { account: ADDR(7) }, 993, 0));
  await run(w, env);
  assert.equal(w.sends.length, 0);
  w.telegram = "ok";
  w.advance(60, 1);
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 1);
  assert.equal(w.textsTo(ANASTASIA).length, 1);
});

test("no daily message while all is well; a daily reminder while something is still wrong", async () => {
  const w = new World();
  const env = mkEnv();
  await run(w, env);
  assert.equal(w.sends.length, 0);
  w.advance(3.5 * 3600, 100); // 06:30 UTC
  await run(w, env);
  assert.equal(w.sends.length, 0, "silent when all is well");
  const reminders = () => w.textsTo(PAUL).filter((x) => /Не всё исправлено/.test(x));
  w.balances.set(cfg.chains[0].gasWallets[1].address.toLowerCase(), 1000n);
  w.advance(86400, 1000);
  await run(w, env);
  assert.equal(reminders().length, 1);
  assert.match(reminders()[0], /still failing: gas:/);
  w.advance(600, 10);
  await run(w, env);
  assert.equal(reminders().length, 1, "once a day");
});

test("the bot token and node urls never appear in a message, a log line or a thrown error", async () => {
  const w = new World();
  const env = mkEnv(new FakeKV(), { RPC_URL_11142220: "https://rpc1.test/?key=SUPERSECRETKEY" });
  w.node["https://rpc1.test/?key=SUPERSECRETKEY"] = "fail";
  w.telegram = "fail";
  w.logs.push(mkLog(TOKEN, EV.Paused, { account: ADDR(7) }, 993, 0));
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => logged.push(a.join(" "));
  try {
    const r = await run(w, env);
    const all = [...logged, ...r.errors, ...w.texts()].join("\n");
    assert.ok(!all.includes("SUPERSECRETKEY"));
    assert.ok(!all.includes(TOKEN_SECRET));
  } finally {
    console.error = orig;
  }
});

test("storage writes stay far below the free plan's 1000 a day on a quiet day", async () => {
  const w = new World();
  const kv = new FakeKV();
  const env = mkEnv(kv);
  for (let i = 0; i < 1440; i++) { w.advance(60, 60); await run(w, env); }
  assert.ok(kv.writes < 300, `writes: ${kv.writes}`);
});

test("a chat that cannot receive does not silence the others, and gets the message when it can again", async () => {
  const w = new World();
  const env = mkEnv();
  w.blockedChats.add(ANASTASIA);
  w.logs.push(mkLog(TOKEN, EV.Paused, { account: ADDR(7) }, 993, 0));
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 1);
  assert.equal(w.textsTo(ANASTASIA).length, 0);
  assert.equal(state(env).retry.length, 1);
  w.blockedChats.clear();
  w.advance(60, 1);
  await run(w, env);
  assert.equal(w.textsTo(ANASTASIA).length, 1);
  assert.equal(w.textsTo(PAUL).length, 1, "the first chat is not sent it twice");
  assert.equal(state(env).retry.length, 0);
});

test("a node that is behind is never asked for blocks past its own head", async () => {
  const w = new World();
  const env = mkEnv();
  await run(w, env);
  // node 1 answers the head, then fails on logs; node 2 is 4 blocks behind: its range must stop at its own head
  w.node["https://rpc1.test"] = "fail";
  w.lag["https://rpc2.test"] = 4;
  w.logs.push(mkLog(TOKEN, EV.Paused, { account: ADDR(7) }, 1008, 0));
  w.advance(60, 15); // head 1015, node 2 sees 1011
  w.logRequests = [];
  await run(w, env);
  assert.ok(w.logRequests.every((r) => r.url === "https://rpc2.test" && r.to <= 1011 - 2), JSON.stringify(w.logRequests));
  // node 2 catches up, node 1 is back: the event at 1008 is still found
  w.lag["https://rpc2.test"] = 0;
  w.node["https://rpc1.test"] = "ok";
  w.advance(60, 5);
  await run(w, env);
  assert.equal(w.textsTo(PAUL).length, 1);
});

test("a record the site cannot be asked about for two days is dropped once, with a last message", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(attested());
  w.site = "down";
  await run(w, env);
  w.advance(49 * 3600, 100);
  await run(w, env);
  assert.equal(Object.keys(state(env).pending).length, 0);
  assert.equal(w.textsTo(PAUL).filter((x) => /листинг проверить не удалось/.test(x)).length, 1);
});

test("while catching up the place is saved every run, so each run reads new blocks", async () => {
  const w = new World();
  const env = mkEnv();
  await run(w, env);
  w.advance(3600, 600);
  await run(w, env);
  const first = state(env).cursors[String(CHAIN.chainId)];
  w.advance(60, 1);
  await run(w, env);
  assert.ok(state(env).cursors[String(CHAIN.chainId)] > first, "the saved cursor moved on the next run");
});

const CREATOR = "0x8c55639566af10424c47f3ad464748ef308d73e0";
const listed = { listed: true, siteMade: true, submissionId: "11111111-2222-3333-4444-555555555555" };

test("a new record shows what the chain says and comes again every 4 hours until a person confirms it", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(attested());
  w.listings.set(UID.toLowerCase(), listed);
  w.claims.set(UID.toLowerCase(), attestation(UID, { creator: CREATOR, iv: 12505n * 10n ** 17n, proof: 3, partner: ADDR(0xbeef), editions: 100n, min: 4_625_000n }));
  const asks = () => w.sends.filter((s) => s.chat === PAUL && s.text.includes("подтвердите"));
  await run(w, env);
  const [m] = asks();
  for (const part of [CREATOR, "Impact Value 1250.5,", "P3", "до 100 шт. не дешевле 4.625 USD", ADDR(0xbeef)]) assert.ok(m.text.includes(part), `${part} in ${m.text}`);
  const id = /ack:([0-9a-f]{10})/.exec(JSON.stringify(m.markup))![1];
  w.advance(3 * 3600, 5);
  await run(w, env);
  assert.equal(asks().length, 1, "not before 4 hours");
  w.advance(3600, 5);
  await run(w, env);
  assert.equal(asks().length, 2);
  await hook(w, env, { id: "cb", from: { id: 111 }, data: `ack:${id}`, message: { message_id: 101, chat: { id: 111 } } });
  w.advance(5 * 3600, 5);
  await run(w, env);
  assert.equal(asks().length, 2, "confirmed");
});

test("when no node can read the record, the message goes out after the grace time and says so", async () => {
  const w = new World();
  const env = mkEnv();
  w.logs.push(attested());
  w.listings.set(UID.toLowerCase(), listed);
  w.callsFail = true;
  await run(w, env);
  assert.equal(w.sends.length, 0);
  w.advance(310, 5);
  await run(w, env);
  assert.match(w.textsTo(PAUL)[0], /прочитать из сети не удалось/);
});

const sold = (amount: bigint, total: bigint) =>
  mkLog(SALE, EV.Sold, { tokenId: BigInt(UID), payer: ADDR(1), recipient: ADDR(1), amount, currency: ADDR(0xc0), payout: { total, creatorPaid: total, platformPaid: 0n, partnerPaid: 0n, beneficiary: ADDR(3), partner: ADDR(0) } }, 995);

test("a sale at or above the approved price is silent, a cheaper one raises a repeating alert", async () => {
  for (const [amount, total, alarm] of [[3n, 30_000_000n, false], [3n, 30_000_003n, false], [3n, 15_000_000n, true], [1n, 12_000_000n, false], [1n, 9_999_999n, true]] as const) {
    const w = new World();
    const env = mkEnv();
    w.claims.set(UID.toLowerCase(), attestation(UID, { creator: CREATOR, iv: 1n, min: 5_000_000n }));
    w.logs.push(sold(amount, total));
    await run(w, env);
    assert.equal(w.textsTo(PAUL).length, alarm ? 1 : 0, String(total));
    if (alarm) assert.match(w.textsTo(PAUL)[0], /дешевле одобренной цены/);
    w.advance(310, 5);
    await run(w, env);
    assert.equal(w.textsTo(PAUL).length, alarm ? 2 : 0);
  }
});

test("a revision 4 sale has no recorded minimum and is not judged", async () => {
  const w = new World();
  w.claims.set(UID.toLowerCase(), attestation(UID, { creator: CREATOR, iv: 1n }, false));
  w.logs.push(sold(1n, 1n));
  await run(w, mkEnv());
  assert.equal(w.sends.length, 0);
});

test("a sale whose record no node can read now is looked at again, not skipped", async () => {
  const w = new World();
  const env = mkEnv();
  w.claims.set(UID.toLowerCase(), attestation(UID, { creator: CREATOR, iv: 1n, min: 5_000_000n }));
  w.logs.push(sold(1n, 5_000_000n));
  w.callsFail = true;
  await run(w, env);
  assert.equal(w.sends.length, 0);
  w.callsFail = false;
  w.advance(60, 1);
  await run(w, env);
  assert.equal(w.textsTo(PAUL).filter((x) => /дешевле одобренной цены/.test(x)).length, 1);
});

test("a change of a Safe's owners or threshold reaches Telegram, whatever the Safe version", async () => {
  const w = new World();
  w.logs.push(
    mkLog(TIMELOCK, EV.AddedOwner, { owner: ADDR(0xa1) }, 993, 0),
    mkLog(TIMELOCK, EV.AddedOwnerOld, { owner: ADDR(0xa2) }, 993, 1),
    mkLog(TIMELOCK, EV.ChangedThreshold, { threshold: 1n }, 994, 0),
  );
  await run(w, mkEnv());
  const t = w.textsTo(PAUL);
  assert.equal(t.length, 3);
  assert.ok(t[0].includes(ADDR(0xa1)) && t[1].includes(ADDR(0xa2)) && t[2].includes("ChangedThreshold: 1"), t.join(" | "));
});

test("finished runs leave a mark for the server's uptime check at least every 10 minutes", async () => {
  const w = new World();
  const env = mkEnv();
  const last = () => Math.max(Number(env.STATE.m.get("beat") ?? 0), Number(JSON.parse(env.STATE.m.get("state") ?? "{}").lastFlush ?? 0));
  for (let i = 0; i < 120; i++) {
    w.advance(60, 60);
    await run(w, env);
    assert.ok(w.now / 1000 - last() < 600, `stale at minute ${i}`);
  }
  // nodes down: no blocks are read and nothing is saved, the mark still moves
  w.node = { "https://rpc1.test": "fail", "https://rpc2.test": "fail" };
  for (let i = 0; i < 40; i++) {
    w.advance(60, 0);
    await run(w, env);
    assert.ok(w.now / 1000 - last() < 660, `stale with nodes down at minute ${i}`);
  }
});
