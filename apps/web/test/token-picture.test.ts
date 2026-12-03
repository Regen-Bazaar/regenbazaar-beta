// Token picture at approval (redesign phase 5, next version 2.4): the approval route pins the light emblem drawn by
// renderEmblemSvg, not the old dark card with text. A local stand-in for the IPFS node records what is pinned and then
// refuses the metadata, so the route stops before any network call to a chain.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createSiweMessage } from "viem/siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const pinned: { name: string; body: string }[] = [];
const ipfs = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c: Buffer) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    const name = /filename="([^"]+)"/.exec(body)?.[1] ?? "";
    pinned.push({ name, body });
    if (name === "trwi.svg") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ Hash: "bafkreitestpicture" }) + "\n");
    } else {
      res.writeHead(500);
      res.end("stop here");
    }
  });
});
await new Promise<void>((r) => ipfs.listen(0, "127.0.0.1", r));
after(() => ipfs.close());

process.env.PGLITE_DIR = "memory://";
process.env.VALIDATOR_AUTH = "personal";
process.env.IPFS_API_URL = `http://127.0.0.1:${(ipfs.address() as AddressInfo).port}`;
process.env.OPERATOR_PRIVATE_KEY = "0x" + "11".repeat(32);

const ORIGIN = "https://app.regenbazaar.com";
const { getDb } = await import("../src/lib/db");
const schema = await import("@rb/db/schema");
const { signApproval } = await import("./sign-approval");
const nonceRoute = await import("../src/app/api/auth/nonce/route");
const signInRoute = await import("../src/app/api/auth/sign-in/route");
const verificationsRoute = await import("../src/app/api/verifications/route");
const { renderEmblemSvg } = await import("../src/lib/emblem");
const db = await getDb();

function req(url: string, o: { method?: string; cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "x-real-ip": "10.9.9.9" };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.cookie) headers.cookie = o.cookie;
  if ((o.method ?? "GET") !== "GET") headers.origin = ORIGIN;
  return new Request(`${ORIGIN}${url}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
}

test("approval pins the light emblem made by renderEmblemSvg, with no text from the impact", async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  await db.insert(schema.users).values({ walletAddress: account.address.toLowerCase(), displayName: "Ada", role: "admin" });
  const nonce = ((await (await nonceRoute.POST(req("/api/auth/nonce", { method: "POST" }))).json()) as { nonce: string }).nonce;
  const now = new Date();
  const message = createSiweMessage({ address: account.address, chainId: 421614, domain: "app.regenbazaar.com", nonce, uri: ORIGIN, version: "1", statement: "Sign in to Regen Bazaar as validator", issuedAt: now, expirationTime: new Date(now.getTime() + 300_000) });
  const signed = await signInRoute.POST(req("/api/auth/sign-in", { method: "POST", body: { message, signature: await account.signMessage({ message }) } }));
  assert.equal(signed.status, 200);
  const cookie = (signed.headers.get("set-cookie") ?? "").split(";")[0];

  const [o] = await db.insert(schema.organizations).values({ walletAddress: `0x${"7".repeat(40)}`, name: "Green Coast Community", slug: "green-coast" }).returning();
  const [s] = await db
    .insert(schema.impactSubmissions)
    .values({
      orgId: o.id, title: "Mangrove planting at Thong Nai Pan", description: "x", status: "pending_verification", ivValue: "56.6", domain: "environment",
      frameworkTags: { sdg: ["SDG-14", "SDG-13"], ebf: [] },
    })
    .returning();

  const res = await verificationsRoute.POST(req("/api/verifications", { method: "POST", cookie, body: { submissionId: s.id, decision: "approve", approval: await signApproval(account, s) } }));
  assert.equal(res.status, 502, "the stand-in refuses the metadata, so listing stops after the picture");
  const picture = pinned.find((p) => p.name === "trwi.svg");
  assert.ok(picture, "a picture was pinned");
  const expected = renderEmblemSvg({ seed: s.id, domain: "environment", sdgs: [14, 13] });
  assert.ok(picture.body.includes(expected), "the pinned file is the emblem for this impact");
  assert.ok(!picture.body.includes("Mangrove planting"), "no title in the picture");
  assert.ok(!picture.body.includes("Green Coast"), "no creator name in the picture");
  assert.equal(renderEmblemSvg({ seed: s.id, domain: "environment", sdgs: [14, 13] }), expected, "the same impact gives the same file");
});
