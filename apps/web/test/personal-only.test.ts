// The shared access code is never accepted next to contract generation 5: authMode turns "personal" by itself.
import { test } from "node:test";
import assert from "node:assert/strict";

delete process.env.VALIDATOR_AUTH; // today's default on a server that forgot the setting
delete process.env.DATABASE_URL;
process.env.PGLITE_DIR = "memory://";
process.env.ADMIN_TOKEN = "shared-code-for-tests-0123456789";

const { authMode, requireActor } = await import("../src/lib/validator-auth");
const { generation5Deployed, getNetwork, mainnetNetworks, allNetworks, NATIVE } = await import("../src/lib/networks");
const validatorsRoute = await import("../src/app/api/validators/route");

const addr = "0x00000000000000000000000000000000000000aa" as const;

test("generation5Deployed: false for today's networks and for the empty main-network stubs, true once contracts are set", () => {
  assert.equal(generation5Deployed(), false);
  for (const n of mainnetNetworks()) assert.equal(generation5Deployed([n]), false);
  const live = { ...mainnetNetworks()[0], primarySale: addr, trwi: addr };
  assert.equal(generation5Deployed([live]), true);
  assert.equal(generation5Deployed([{ ...live, primarySaleVersion: 3 }]), false); // revision 4 does not count
  assert.equal(generation5Deployed([{ ...live, trwi: NATIVE }]), false); // half set is not deployed
  for (const n of allNetworks()) assert.equal(generation5Deployed([n]), false);
  assert.ok(getNetwork("arbitrum-sepolia"));
});

test("authMode: shared by default today, personal whatever the setting once generation 5 is deployed", () => {
  assert.equal(authMode(false), "shared");
  assert.equal(authMode(true), "personal");
  process.env.VALIDATOR_AUTH = "personal";
  assert.equal(authMode(false), "personal");
  delete process.env.VALIDATOR_AUTH;
});

test("today's testnet behaviour stays: the shared code still opens the validators route when nothing runs generation 5", async () => {
  const ok = await validatorsRoute.GET(new Request("https://app.regenbazaar.com/api/validators", { headers: { "x-admin-token": process.env.ADMIN_TOKEN!, "x-real-ip": "10.1.1.1" } }));
  assert.equal(ok.status, 200);
  const none = await requireActor(new Request("https://app.regenbazaar.com/api/validators"));
  assert.ok("response" in none);
});

test("in personal mode the shared code opens nothing, validators route included", async () => {
  process.env.VALIDATOR_AUTH = "personal";
  const r = await validatorsRoute.GET(new Request("https://app.regenbazaar.com/api/validators", { headers: { "x-admin-token": process.env.ADMIN_TOKEN!, "x-real-ip": "10.1.1.2" } }));
  assert.equal(r.status, 401);
  const p = await validatorsRoute.POST(new Request("https://app.regenbazaar.com/api/validators", { method: "POST", headers: { "x-admin-token": process.env.ADMIN_TOKEN!, "content-type": "application/json", origin: "https://app.regenbazaar.com", "x-real-ip": "10.1.1.3" }, body: JSON.stringify({ wallet: addr, role: "admin" }) }));
  assert.equal(p.status, 401);
  delete process.env.VALIDATOR_AUTH;
});
