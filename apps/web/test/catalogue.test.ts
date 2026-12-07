// Catalogue rules of the redesign (phase 2): the sort rule, the filters, the emblem and the facts on a card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SORTS, catalogueHref, effectiveSort, filterItems, sortItems, type CatItem } from "../src/lib/catalogue";
import { emblemMarkup, renderEmblemSvg } from "../src/lib/emblem";
import { countryName, impactFacts, periodText, proofNumber } from "../src/lib/impact-facts";
import { sdgInk, sdgNumbers } from "../src/lib/sdg";

const item = (id: string, p: Partial<CatItem>): CatItem => ({
  id, title: id, area: "environment", country: null, sdg: [], proof: 2, iv: 10, v02: true, created: 0, price: 1, left: 50, buyable: true, partner: null, ...p,
});

test("no sort by Impact Value across mixed areas; inside one area it is allowed", () => {
  assert.equal(effectiveSort("iv", undefined), "new");
  assert.equal(effectiveSort("iv", "environment"), "iv");
  // the old orders are gone: they fall back to newest
  for (const old of ["value", "score", "anything"]) assert.equal(effectiveSort(old, "environment"), "new");
  assert.equal(effectiveSort(undefined, undefined), "new");
  assert.ok(!SORTS.some((s) => /100|per \$|dollar/i.test(s.label)));
});

test("orders: newest, price, editions left, proof level, Impact Value", () => {
  const a = item("a", { created: 3, price: 5, left: 10, proof: 1, iv: 7 });
  const b = item("b", { created: 2, price: 1, left: 90, proof: 3, iv: 9 });
  const c = item("c", { created: 1, price: null, left: null, buyable: false, proof: 2, iv: 500, v02: false });
  const ids = (s: Parameters<typeof sortItems>[1]) => sortItems([c, a, b], s).map((r) => r.id).join("");
  assert.equal(ids("new"), "abc");
  assert.equal(ids("price"), "bac"); // not on sale goes last
  assert.equal(ids("left"), "abc");
  assert.equal(ids("proof"), "bca");
  assert.equal(ids("iv"), "bac"); // the earlier method is on another scale and follows
});

test("filters: area, proof at least, place, goal, search, and what can be bought", () => {
  const rows = [
    item("mangroves", { area: "environment", proof: 2, country: "TH", sdg: [13, 14] }),
    item("lessons", { area: "education", proof: 1, country: "VN", sdg: [4] }),
    item("sold", { area: "environment", proof: 3, country: "TH", buyable: false, left: 0 }),
  ];
  const ids = (f: Parameters<typeof filterItems>[1]) => filterItems(rows, f).map((r) => r.id);
  assert.deepEqual(ids({}), ["mangroves", "lessons"]);
  assert.deepEqual(ids({ all: true }), ["mangroves", "lessons", "sold"]);
  assert.deepEqual(ids({ area: "environment", all: true }), ["mangroves", "sold"]);
  assert.deepEqual(ids({ proof: 2 }), ["mangroves"]);
  assert.deepEqual(ids({ country: "VN" }), ["lessons"]);
  assert.deepEqual(ids({ sdg: 14 }), ["mangroves"]);
  assert.deepEqual(ids({ q: " LESS " }), ["lessons"]);
});

test("links carry only the chosen values, encoded", () => {
  assert.equal(catalogueHref({}), "/marketplace");
  assert.equal(catalogueHref({ q: "Fisherman's \"Village\" \\ a&b", domain: "", all: false }), "/marketplace?q=Fisherman%27s+%22Village%22+%5C+a%26b");
  assert.equal(catalogueHref({ domain: "education", all: true }), "/marketplace?domain=education&all=1");
});

test("emblem: the same impact gives the same picture, and no text gets in", () => {
  const input = { seed: "12d4ed94-0293-44ff-93a2-aaa8b53280bf", domain: "environment", sdgs: [12, 13, 14, 15, 4] };
  assert.equal(renderEmblemSvg(input), renderEmblemSvg(input));
  assert.notEqual(renderEmblemSvg(input), renderEmblemSvg({ ...input, seed: "another" }));
  assert.ok(!/<text/.test(renderEmblemSvg(input)));
  // an unknown area, unknown goals and a hostile id cannot break out of the markup
  const odd = emblemMarkup({ seed: '"><script>', domain: '"><script>', sdgs: [99, -1, 4] }, '"><script>');
  assert.ok(!odd.includes("<script") && odd.includes('id="emb-script"'));
  assert.equal((emblemMarkup({ seed: "x", domain: "health", sdgs: [] }).match(/<circle/g) ?? []).length, 17); // 16 dots and the plain ring
});

test("facts and labels come from the stored result", () => {
  const facts = impactFacts({
    breakdown: [
      { actionType: "mangroves_planted", quantity: 3000 },
      { actionType: "waste_collected_kg", quantity: 380 },
      { actionType: "waste_collected_kg", quantity: 20.5 },
      { actionType: "brand_new_action", quantity: 2 },
      { actionType: "students_taught", quantity: 0 },
    ],
  });
  assert.deepEqual(facts.map((f) => f.short), ["3,000 mangroves", "401 kg", "2 brand new action"]);
  assert.deepEqual(impactFacts(null), []);
  assert.equal(countryName({ country: "TH" }), "Thailand");
  assert.equal(countryName({ country: "<b>" }), null);
  assert.equal(periodText({ periodStart: "2026-03-01", periodEnd: "2026-03-31" }), "March 2026");
  assert.equal(periodText({ periodStart: "2026-01-10", periodEnd: "2026-06-02" }), "Jan to Jun 2026");
  assert.equal(periodText({}), null);
  assert.equal(proofNumber("P3"), 3);
  assert.equal(proofNumber(null), 0);
  assert.deepEqual(sdgNumbers(["SDG-13", "SDG-13", "SDG-99", "x"]), [13]);
  assert.equal(sdgInk(4), "#ffffff");
  assert.equal(sdgInk(11), "#25150d");
});

test("a public place is rounded to about one kilometre", async () => {
  const { publicLocation, publicPlace } = await import("../src/lib/place");
  assert.deepEqual(publicPlace({ lat: 9.787431, lon: 100.058219 }), { lat: 9.79, lon: 100.06 });
  assert.deepEqual(publicLocation({ lat: 9.787431, lon: 100.058219, ecosystem: "mangrove" }), { lat: 9.79, lon: 100.06, ecosystem: "mangrove" });
  for (const bad of [null, {}, { lat: "9", lon: 1 }, { lat: 91, lon: 0 }, { lat: 0, lon: 181 }, { lat: NaN, lon: 0 }]) assert.equal(publicPlace(bad), null);
  assert.equal(publicLocation(null), null);
});
