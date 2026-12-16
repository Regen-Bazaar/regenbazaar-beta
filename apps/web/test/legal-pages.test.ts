import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRIVACY, SUPPORT_EMAIL, TERMS } from "../src/lib/legal.ts";

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const words = (s: typeof TERMS) => s.map((x) => `${x.title}. ${x.text}`).join("\n");
const all = `${words(TERMS)}\n${words(PRIVACY)}`;

test("terms state the owner's decisions: a community DAO, own risk, no external audit yet", () => {
  assert.match(words(TERMS), /community and works as a DAO/);
  assert.match(words(TERMS), /no company behind it/);
  assert.match(words(TERMS), /at your own risk/);
  assert.match(words(TERMS), /have not had an external audit yet/);
});

test("the words keep to the project's wording and name no person", () => {
  assert.doesNotMatch(all, /fund(ing|raise)|donat|certificate|guarantee|[—–]/i);
  assert.doesNotMatch(all, /(?<!impact )creator/i);
  assert.doesNotMatch(all, /\bPaul\b|\bBurg\b/);
});

test("both pages give the support address", () => {
  assert.equal(SUPPORT_EMAIL, "info@regenbazaar.com");
  assert.ok(TERMS.some((s) => s.email) && PRIVACY.some((s) => s.email));
});

test("the pages are linked from the footer and the sitemap, the terms from the buy step", () => {
  for (const href of ["/terms", "/privacy"]) {
    assert.ok(src("components/Footer.tsx").includes(`href: "${href}"`), href);
    assert.ok(src("app/sitemap.ts").includes(`"${href}"`), href);
  }
  assert.ok(src("components/impact/BuyBlock.tsx").includes('href="/terms"'));
});
