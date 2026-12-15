// Sanctions check: the OFAC file is parsed safely, a bad download never replaces the last good list, a listed wallet is
// refused and logged, and an old list stops sales on a main network only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "@rb/db/testing";
import * as schema from "@rb/db/schema";
import { MAX_BYTES, parseSdnAddresses, refreshSanctions, sanctionedAmong, sanctionsGate, STALE_MS, type Fetcher } from "../src/lib/sanctions";

const A = "0x1CAb8177ACe78b1B6B1c393371F4f2dCAE40CbEB"; // mixed case on purpose
const B = "0x252a8bd2319d8a555b872990601221b3a2053bce";
const line = (id: number, coin: string, addr: string) => `${id},"SOME NAME",-0- ,"CYBER2",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"Digital Currency Address - ${coin} ${addr}; Linked To: X."\n`;
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const bigFile = (n: number) => line(1, "ETH", A) + line(2, "USDT", B) + Array.from({ length: n }, (_, i) => line(10 + i, "ETH", addr(i + 1))).join("") + "x".repeat(1_100_000);
const file = (text: string): Fetcher => async () => ({ ok: true, status: 200, bytes: new TextEncoder().encode(text) });
const small = { minBytes: 10, minAddresses: 2 };
const testnet = { chain: { testnet: true } } as never;
const mainnet = { chain: { id: 42220, testnet: false } } as never;

test("the parser takes Ethereum-style addresses only, lower-cased, once, and ignores other coins and lookalikes", () => {
  const text = line(1, "ETH", A) + line(2, "XBT", "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh") + line(3, "TRX", "TQrY8tryqsYVCYS3MFbtffiPp2ccyn4STm") + line(4, "USDC", A) + line(5, "ETH", "0x1234") + line(6, "ETH", B + "ff");
  assert.deepEqual(parseSdnAddresses(text), [A.toLowerCase()]);
  assert.deepEqual(parseSdnAddresses("no addresses here"), []);
});

test("a good download replaces the list; a failing, small, odd or shrunken one leaves the last good list as it was", async () => {
  const { db } = await createTestDb();
  assert.deepEqual(await refreshSanctions(db, file(line(1, "ETH", A) + line(2, "ETH", B)), new Date("2026-12-14T00:00:00Z"), small), { ok: true, count: 2 });
  assert.deepEqual((await sanctionedAmong(db, [A, B, addr(7)])).sort(), [A.toLowerCase(), B].sort());
  const keep = async () => (await sanctionedAmong(db, [A, B])).length;
  assert.equal(await keep(), 2);
  const bad: [string, Fetcher, typeof small | undefined][] = [
    ["not ok", async () => ({ ok: false, status: 503, bytes: new Uint8Array() }), small],
    ["throws", async () => { throw new Error("network down"); }, small],
    ["too small", file("tiny"), undefined],
    ["no addresses", file("x".repeat(2_000_000)), undefined],
    ["oversized", async () => ({ ok: true, status: 200, bytes: new Uint8Array(MAX_BYTES + 1) }), small],
  ];
  for (const [name, f, lim] of bad) {
    const r = await refreshSanctions(db, f, new Date("2026-12-15T00:00:00Z"), lim);
    assert.equal(r.ok, false, name);
    assert.equal(await keep(), 2, `${name}: list kept`);
  }
  const [meta] = await db.select().from(schema.sanctionsMeta).where(eq(schema.sanctionsMeta.id, 1));
  assert.equal(meta.loadedAt?.toISOString(), "2026-12-14T00:00:00.000Z"); // the time of the last good load, not of the failures
  assert.match(meta.lastError ?? "", /small|addresses|larger/);
  // a list under half the size of the last good one is refused (a cut-off file)
  const one = await refreshSanctions(db, file(line(1, "ETH", A) + line(2, "ETH", B) + line(3, "ETH", addr(3)) + line(4, "ETH", addr(4)) + line(5, "ETH", addr(5)) + line(6, "ETH", addr(6))), new Date("2026-12-15T01:00:00Z"), small);
  assert.equal(one.ok, true);
  const cut = await refreshSanctions(db, file(line(1, "ETH", A) + line(2, "ETH", B)), new Date("2026-12-15T02:00:00Z"), small);
  assert.equal(cut.ok, false);
  assert.match(cut.error ?? "", /shrank/);
  // an address that left the list is removed with the next good load
  assert.equal((await refreshSanctions(db, file(line(1, "ETH", A) + line(3, "ETH", addr(3)) + line(4, "ETH", addr(4))), new Date("2026-12-15T03:00:00Z"), small)).ok, true);
  assert.deepEqual(await sanctionedAmong(db, [B]), []);
});

test("a listed wallet is refused in any letter case, on every network, and the case is logged", async () => {
  const { db } = await createTestDb();
  await refreshSanctions(db, file(line(1, "ETH", A) + line(2, "ETH", B)), new Date(), small);
  for (const net of [testnet, mainnet]) {
    const r = await sanctionsGate(db, net, [{ role: "buyer", wallet: A.toUpperCase().replace("0X", "0x") }]);
    assert.equal(r?.status, 403);
    assert.equal(r?.error, "this purchase cannot be completed");
  }
  assert.equal((await sanctionsGate(db, testnet, [{ role: "buyer", wallet: addr(9) }, { role: "partner", wallet: null }])), null);
  const rows = await db.select().from(schema.actionLog).where(eq(schema.actionLog.action, "sanctions_hit"));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].actorWallet, A.toLowerCase());
  assert.match(rows[0].note ?? "", /buyer/);
  // payout and partner wallets count as well
  assert.equal((await sanctionsGate(db, testnet, [{ role: "payout", wallet: B }]))?.status, 403);
  assert.equal((await sanctionsGate(db, testnet, [{ role: "partner", wallet: B }]))?.status, 403);
});

test("an old or missing list stops sales on a main network only", async () => {
  const { db } = await createTestDb();
  const now = new Date("2026-12-20T00:00:00Z");
  // never loaded
  assert.equal((await sanctionsGate(db, mainnet, [{ role: "buyer", wallet: addr(9) }], now))?.status, 503);
  assert.equal(await sanctionsGate(db, testnet, [{ role: "buyer", wallet: addr(9) }], now), null);
  await refreshSanctions(db, file(line(1, "ETH", A) + line(2, "ETH", B)), new Date(now.getTime() - STALE_MS + 3_600_000), small);
  assert.equal(await sanctionsGate(db, mainnet, [{ role: "buyer", wallet: addr(9) }], now), null);
  assert.equal((await sanctionsGate(db, mainnet, [{ role: "buyer", wallet: addr(9) }], new Date(now.getTime() + 2 * 3_600_000)))?.status, 503);
  assert.equal(await sanctionsGate(db, testnet, [{ role: "buyer", wallet: addr(9) }], new Date(now.getTime() + 30 * 86_400_000)), null);
  assert.ok((await db.select().from(schema.actionLog).where(eq(schema.actionLog.action, "sanctions_stale"))).length >= 1);
});

test("the real file layout parses: a long file keeps working and the count is exact", async () => {
  const { db } = await createTestDb();
  const r = await refreshSanctions(db, file(bigFile(300)), new Date());
  assert.deepEqual(r, { ok: true, count: 302 });
});

test("a stale list writes one log line an hour, not one per request", async () => {
  const { db } = await createTestDb();
  for (let i = 0; i < 5; i++) assert.equal((await sanctionsGate(db, mainnet, [{ role: "buyer", wallet: addr(9) }]))?.status, 503);
  assert.equal((await db.select().from(schema.actionLog).where(eq(schema.actionLog.action, "sanctions_stale"))).length, 1);
});
