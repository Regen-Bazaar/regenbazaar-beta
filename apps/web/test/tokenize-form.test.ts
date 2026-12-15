import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCost, parseContextV02, parseLocation, parseProofLinks, parseRegistry } from "@rb/pipeline";
import { EMPTY_FORM, fullDescription, registryOf, checkForm, exampleForm, expectedLevel, fixList, normalizeLink, toSubmitBody } from "../src/lib/tokenize/form.ts";

const WALLET = "0x00000000000000000000000000000000000000Aa";

test("the example with a wallet has nothing to fix, and its body passes the server's own parsers", () => {
  const f = exampleForm(WALLET);
  assert.deepEqual(checkForm(f), []);
  const body = toSubmitBody(f) as Record<string, unknown>;
  assert.equal(parseProofLinks(body.proofLinks).ok, true);
  assert.equal(parseLocation(body.location).ok, true);
  assert.equal(parseRegistry(body.registry).ok, true);
  assert.equal(parseContextV02(body.context).ok, true);
  assert.equal(parseCost(body.cost).ok, true);
  assert.equal(Array.isArray(body.actions) && (body.actions as unknown[]).length, 3);
  assert.equal(body.payoutWallet, WALLET);
});

test("the example without a connected wallet asks for one and invents none", () => {
  const f = exampleForm();
  assert.equal(f.payoutWallet, "");
  assert.deepEqual(fixList(checkForm(f)), [{ step: 0, fix: "Connect your payout wallet" }]);
});

test("an empty form lists the text, title, creator, wallet and a link", () => {
  const fixes = fixList(checkForm(EMPTY_FORM)).map((x) => x.fix);
  assert.deepEqual(fixes, ["Describe what you did", "Add a title", "Add your name or organisation", "Connect your payout wallet", "Place the pin on the map", "Add a public link as proof"]);
});

test("field checks: text without numbers, wallet, dates, coordinates, costs without currency", () => {
  const f = { ...exampleForm(WALLET), description: "We cleaned the beach.", actions: [], actionsFromText: "" };
  assert.match(checkForm(f)[0].text, /Add numbers/);
  assert.match(checkForm({ ...exampleForm("0x7a3f c21e") })[0].text, /not a wallet address/);
  assert.equal(checkForm({ ...exampleForm(WALLET), periodEnd: "2026-02-01" })[0].text, "The end is before the start.");
  assert.equal(checkForm({ ...exampleForm(WALLET), lat: "95" })[0].field, "lat");
  assert.equal(checkForm({ ...exampleForm(WALLET), lon: "" })[0].field, "lon");
  assert.equal(checkForm({ ...exampleForm(WALLET), currency: "" })[0].fix, "Choose a currency");
  assert.equal(checkForm({ ...exampleForm(WALLET), hours: "-3" })[0].field, "hours");
  assert.equal(checkForm({ ...exampleForm(WALLET), registry: "verra", serial: "bad serial!" })[0].field, "serial");
});

test("the place is required and is sent as the pin gave it", () => {
  const f = { ...exampleForm(WALLET), lat: "", lon: "" };
  assert.deepEqual(fixList(checkForm(f)), [{ step: 2, fix: "Place the pin on the map" }]);
  assert.deepEqual((toSubmitBody({ ...f, lat: "9.78700", lon: "100.05800" }) as { location: unknown }).location, { lat: 9.787, lon: 100.058, ecosystem: "mangrove" });
});

test("a changed text sends no stale action list", () => {
  const f = { ...exampleForm(WALLET), description: "We planted 10 trees." };
  assert.equal((toSubmitBody(f) as Record<string, unknown>).actions, undefined);
});

test("links: https only, no credentials, no duplicates, at most 10; hostile input is refused", () => {
  assert.deepEqual(normalizeLink(" facebook.com/greencoast "), { ok: true, url: "https://facebook.com/greencoast" });
  assert.equal(normalizeLink("haadyao cleanup post").ok, false);
  assert.equal(normalizeLink("http://example.org/a").ok, false);
  assert.equal(normalizeLink("javascript:alert(1)").ok, false);
  assert.equal(normalizeLink("https://user:pw@example.org/").ok, false);
  assert.equal(normalizeLink("https://localhost/").ok, false);
  assert.equal(normalizeLink("https://example.org/it's?q=\"x\"\\y").ok, true);
  assert.equal(normalizeLink("https://example.org/a", ["https://example.org/a"]).ok, false);
  const ten = Array.from({ length: 10 }, (_, i) => `https://example.org/${i}`);
  assert.equal(normalizeLink("https://example.org/new", ten).ok, false);
  for (const l of ["https://facebook.com/greencoast", "https://example.org/it's?q=%22x%22"]) assert.equal(parseProofLinks([l]).ok, true);
});

test("expected level: none, one link, two links", () => {
  assert.equal(expectedLevel(EMPTY_FORM), 0);
  assert.equal(expectedLevel({ ...EMPTY_FORM, links: ["https://a.org/", "https://b.org/"] }, new Set(["https://b.org/"])), 1);
  assert.equal(expectedLevel({ ...EMPTY_FORM, links: ["https://a.org/"] }), 1);
  assert.equal(expectedLevel(exampleForm()), 2);
});

test("an action in the creator's words travels inside the text and never as a scored action", () => {
  const f = { ...exampleForm(WALLET), otherActions: "We repaired 2 fishing boats; it's \"new\" work \\ path" };
  const body = toSubmitBody(f) as { description: string; actions: { actionType: string }[] };
  assert.ok(body.description.startsWith(f.description));
  assert.ok(body.description.endsWith(f.otherActions));
  assert.equal(body.actions.length, 3);
  assert.equal(fullDescription({ description: "x", otherActions: "  " }), "x");
  const long = { ...f, description: "1".repeat(4990), actionsFromText: "1".repeat(4990) };
  assert.equal(checkForm(long)[0].fix, "Shorten your text");
});

test("the serial number is sent only with a carbon standard", () => {
  assert.deepEqual(registryOf({ registry: "verra", serial: " 8842-TH-BC-2026-0418 " }), { standard: "verra", serial: "8842-TH-BC-2026-0418" });
  assert.deepEqual(registryOf({ registry: "other", serial: "X1" }), { standard: "other" });
  assert.deepEqual(registryOf({ registry: "none", serial: "X1" }), { standard: "none" });
  assert.equal(registryOf({ registry: "", serial: "" }), undefined);
  for (const r of ["verra", "other", "none"]) assert.equal(parseRegistry(registryOf({ registry: r, serial: "A-1" })).ok, true);
});

test("photos: the confirmation is required, they are named for the server by the draft's number, a dated and placed photo lifts the expected level", () => {
  const photo = { id: "11111111-2222-4333-8444-555555555555", name: "IMG_1.jpg", takenAt: "2026-03-08T09:14:00.000Z", hasPlace: true };
  const f = { ...exampleForm(WALLET), photos: [photo, { ...photo, id: "21111111-2222-4333-8444-555555555555", takenAt: undefined }] };
  assert.deepEqual(fixList(checkForm(f)), [{ step: 3, fix: "Confirm that you may publish the photos" }]);
  const ok = { ...f, consent: true };
  assert.deepEqual(checkForm(ok), []);
  assert.deepEqual((toSubmitBody(ok, "draft-number-0000001") as Record<string, unknown>).photos, { holding: "draft-number-0000001", ids: [photo.id, "21111111-2222-4333-8444-555555555555"], cover: photo.id, consent: true });
  assert.equal((toSubmitBody(exampleForm(WALLET), "draft-number-0000001") as Record<string, unknown>).photos, undefined);
  assert.equal(expectedLevel({ links: ["https://a.org/"], photos: [photo] }), 2);
  assert.equal(expectedLevel({ links: ["https://a.org/"], photos: [{ ...photo, hasPlace: false }] }), 1);
  assert.equal(expectedLevel({ links: [], photos: [photo] }), 0);
});
