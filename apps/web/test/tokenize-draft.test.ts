import { test } from "node:test";
import assert from "node:assert/strict";
import { DRAFTS_KEY, MAX_DRAFTS, canStore, isEmptyForm, loadDrafts, removeDraft, sanitizeForm, saveDraft, savedText, type Store } from "../src/lib/tokenize/draft.ts";
import { EMPTY_FORM, exampleForm } from "../src/lib/tokenize/form.ts";

function memory(): Store & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}
const refusing: Store = {
  getItem: () => null,
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {},
};

test("a draft survives a round trip with its step, text and awkward characters", () => {
  const s = memory();
  const form = { ...exampleForm("0x00000000000000000000000000000000000000Aa"), title: "Fisherman's \"Village\" \\ cleanup\nline two" };
  assert.equal(saveDraft(s, { id: "a-1", savedAt: "2026-11-28T10:00:00.000Z", step: 3, form }), true);
  const [d] = loadDrafts(s);
  assert.equal(d.step, 3);
  assert.deepEqual(d.form, form);
});

test("saving the same draft replaces it; newest first; at most five; removing the last clears the key", () => {
  const s = memory();
  for (let i = 0; i < 7; i++) saveDraft(s, { id: `d-${i}`, savedAt: `2026-11-2${i}T10:00:00.000Z`, step: 0, form: { ...EMPTY_FORM, title: `t${i}` } });
  saveDraft(s, { id: "d-6", savedAt: "2026-11-29T10:00:00.000Z", step: 2, form: { ...EMPTY_FORM, title: "again" } });
  const all = loadDrafts(s);
  assert.equal(all.length, MAX_DRAFTS);
  assert.equal(all[0].form.title, "again");
  assert.equal(all.filter((d) => d.id === "d-6").length, 1);
  for (const d of all) removeDraft(s, d.id);
  assert.equal(s.data.has(DRAFTS_KEY), false);
});

test("a device that refuses storage is detected, and saving reports the refusal", () => {
  assert.equal(canStore(refusing), false);
  assert.equal(canStore(null), false);
  assert.equal(canStore(memory()), true);
  assert.equal(saveDraft(refusing, { id: "a", savedAt: new Date().toISOString(), step: 0, form: EMPTY_FORM }), false);
});

test("stored data is not trusted: damaged or hostile content is dropped or cut to shape", () => {
  const s = memory();
  s.data.set(DRAFTS_KEY, "{not json");
  assert.deepEqual(loadDrafts(s), []);
  s.data.set(DRAFTS_KEY, JSON.stringify([{ id: "<script>", savedAt: "x", form: {} }, 5, null, { id: "ok", savedAt: "2026-11-28T10:00:00Z", step: 99, form: { title: 7, links: ["javascript:alert(1)", "https://a.org/x", "https://a.org/x"], actions: [{ actionType: "DROP TABLE", quantity: 1 }, { actionType: "trees_planted", quantity: "9", unit: 5 }], spent: { materials: "10", hack: "1" }, currency: "usd", adjacent: "yes", extra: "x" } }]));
  const [d, ...rest] = loadDrafts(s);
  assert.equal(rest.length, 0);
  assert.equal(d.step, 0);
  assert.equal(d.form.title, "");
  assert.deepEqual(d.form.links, ["https://a.org/x"]);
  assert.deepEqual(d.form.actions, [{ actionType: "trees_planted", quantity: 0, unit: "" }]);
  assert.deepEqual(d.form.spent, { materials: "10" });
  assert.equal(d.form.currency, "");
  assert.equal(d.form.adjacent, false);
  assert.equal("extra" in d.form, false);
  assert.equal(sanitizeForm("x"), null);
});

test("an untouched form is not a draft; the saved time reads as today, yesterday or a date", () => {
  assert.equal(isEmptyForm(EMPTY_FORM), true);
  assert.equal(isEmptyForm({ ...EMPTY_FORM, title: "x" }), false);
  assert.equal(isEmptyForm({ ...EMPTY_FORM, payoutWallet: "0x0000000000000000000000000000000000000001" }), true, "the connected wallet alone is not a draft");
  assert.equal(isEmptyForm({ ...EMPTY_FORM, partnerId: "00000000-0000-0000-0000-000000000001" }), true, "a partner's link alone is not a draft");
  const now = new Date(2026, 10, 28, 15, 0);
  assert.equal(savedText(new Date(2026, 10, 28, 14, 2).toISOString(), now), "14:02");
  assert.equal(savedText(new Date(2026, 10, 27, 18, 40).toISOString(), now), "yesterday 18:40");
  assert.equal(savedText(new Date(2026, 10, 12, 9, 5).toISOString(), now), "12 Nov 09:05");
});
