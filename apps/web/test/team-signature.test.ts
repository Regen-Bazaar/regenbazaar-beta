// Team actions that move money or power are signed by the admin's wallet: creating a partner (payout address and
// share), adding a member, changing a role, removing a member (approving a withdrawal: revision4-site.test.ts).
// Real route handlers on an in-memory Postgres (PGlite).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { eq, sql } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";

const ORIGIN = "https://app.regenbazaar.com";
const HOST = "app.regenbazaar.com";

const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { signTeamAction } = await import("./sign-approval");
const { issueNonce } = await import("../src/lib/validator-auth");
const signInRoute = await import("../src/app/api/auth/sign-in/route");
const partnersRoute = await import("../src/app/api/partners/route");
const validatorsRoute = await import("../src/app/api/validators/route");
const validatorRoute = await import("../src/app/api/validators/[id]/route");

const db = await getDb();
let ip = 0;
type Account = ReturnType<typeof privateKeyToAccount>;
const fresh = () => privateKeyToAccount(generatePrivateKey());

function req(url: string, o: { method?: string; cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "x-real-ip": `10.11.${Math.floor(++ip / 250) % 250}.${ip % 250}` };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(async () => {
  for (const t of ["action_log", "validator_sessions", "auth_nonces", "partners"]) await db.execute(sql.raw(`delete from ${t}`));
  await db.execute(sql`update verifications set validator_id = null`);
  await db.execute(sql`delete from users`);
});

async function member(role: "validator" | "admin", name: string = role) {
  const account = fresh();
  const [u] = await db.insert(schema.users).values({ walletAddress: account.address.toLowerCase(), displayName: name, role }).returning();
  const now = new Date();
  const message = createSiweMessage({ address: account.address, chainId: 421614, domain: HOST, nonce: await issueNonce(), uri: ORIGIN, version: "1", statement: "Sign in to Regen Bazaar as validator", issuedAt: now, expirationTime: new Date(now.getTime() + 300_000) });
  const res = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: { message, signature: await account.signMessage({ message }) } }));
  assert.equal(res.status, 200);
  return { id: u.id, account, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}

const lines = async (action: string) => (await db.select().from(schema.actionLog)).filter((l) => l.action === action);
const PAYOUT = "0x" + "1".repeat(40);

test("a partner's payout address and share are created only with the admin's signature over exactly them", async () => {
  const adm = await member("admin");
  const body = { name: "DeCleanup", payoutAddress: PAYOUT, feeBps: 500 };
  const create = (signed?: unknown) => partnersRoute.POST(req("/api/partners", { method: "POST", cookie: adm.cookie, body: { ...body, signed } }));
  assert.equal((await create()).status, 401, "not signed");
  const otherAddress = await signTeamAction(adm.account, { action: "partner_create", ...body, payoutAddress: "0x" + "2".repeat(40) });
  assert.equal((await create(otherAddress)).status, 401, "signed another payout address");
  const otherShare = await signTeamAction(adm.account, { action: "partner_create", ...body, feeBps: 100 });
  assert.equal((await create(otherShare)).status, 401, "signed another share");
  assert.equal((await create(await signTeamAction(fresh(), { action: "partner_create", ...body }))).status, 401, "another wallet");
  assert.equal((await db.select().from(schema.partners)).length, 0, "nothing created");

  const good = await signTeamAction(adm.account, { action: "partner_create", ...body });
  assert.equal((await create(good)).status, 201);
  const [line] = await lines("partner_create");
  assert.deepEqual(line.signed, { wallet: adm.account.address.toLowerCase(), ...good }, "the signature is kept on the log line");
  assert.equal((await create(good)).status, 401, "the same signature cannot be used twice");
  assert.equal((await db.select().from(schema.partners)).length, 1);
});

test("adding a team member needs the admin's signature naming the wallet and role", async () => {
  const adm = await member("admin");
  const w = fresh().address;
  const add = (role: string, signed?: unknown) => validatorsRoute.POST(req("/api/validators", { method: "POST", cookie: adm.cookie, body: { wallet: w, name: "Newcomer", role, signed } }));
  assert.equal((await add("validator")).status, 401, "not signed");
  const asValidator = await signTeamAction(adm.account, { action: "validator_add", wallet: w, name: "Newcomer", role: "validator" });
  assert.equal((await add("admin", asValidator)).status, 401, "signed validator, sent admin");
  const signIn = await signTeamAction(adm.account, { action: "validator_add", wallet: w, name: "Newcomer", role: "validator" }, { statement: "Sign in to Regen Bazaar as validator" });
  assert.equal((await add("validator", signIn)).status, 401, "a sign-in message is not a confirmation");
  assert.equal((await db.select().from(schema.users).where(eq(schema.users.walletAddress, w.toLowerCase()))).length, 0);
  assert.equal((await add("validator", await signTeamAction(adm.account, { action: "validator_add", wallet: w.toUpperCase().replace("0X", "0x"), name: "Newcomer", role: "validator" }))).status, 201, "address case does not matter");
  const [line] = await lines("validator_add");
  assert.equal((line.signed as { wallet: string }).wallet, adm.account.address.toLowerCase());
});

test("changing a role and removing a member need the admin's signature naming that member", async () => {
  const adm = await member("admin");
  const v = await member("validator", "Vera");
  const other = await member("validator", "Otto");
  const patch = (id: string, body: Record<string, unknown>) => validatorRoute.PATCH(req(`/api/validators/${id}`, { method: "PATCH", cookie: adm.cookie, body }), params(id));
  const roleOf = async (id: string) => (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0];

  assert.equal((await patch(v.id, { role: "admin" })).status, 401, "not signed");
  const forOtto = await signTeamAction(adm.account, { action: "role_change", userId: other.id, wallet: other.account.address, role: "admin" });
  assert.equal((await patch(v.id, { role: "admin", signed: forOtto })).status, 401, "signed for another member");
  assert.equal((await roleOf(v.id)).role, "validator");
  const promote = await signTeamAction(adm.account, { action: "role_change", userId: v.id, wallet: v.account.address, role: "admin" });
  assert.equal((await patch(v.id, { role: "admin", signed: promote })).status, 200);
  assert.equal((await roleOf(v.id)).role, "admin");
  assert.ok((await lines("role_change"))[0].signed);

  assert.equal((await patch(other.id, { remove: true })).status, 401, "not signed");
  const promoteAsRemove = await signTeamAction(adm.account, { action: "role_change", userId: other.id, wallet: other.account.address, role: "admin" });
  assert.equal((await patch(other.id, { remove: true, signed: promoteAsRemove })).status, 401, "a role change is not a removal");
  assert.equal((await roleOf(other.id)).active, true);
  const remove = await signTeamAction(adm.account, { action: "validator_remove", userId: other.id, wallet: other.account.address });
  assert.equal((await patch(other.id, { remove: true, signed: remove })).status, 200);
  assert.equal((await roleOf(other.id)).active, false);
  assert.ok((await lines("validator_remove"))[0].signed);

  assert.equal((await patch(v.id, { endSessions: true })).status, 200, "ending sessions only takes power away: no signature");
});
