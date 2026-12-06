import { test } from "node:test";
import assert from "node:assert/strict";
import { singularUnit } from "../src/lib/unit-label";

test("the unit after 'per' is singular; symbols stay as they are", () => {
  const cases: [string, string][] = [["trees", "tree"], ["animals", "animal"], ["people", "person"], ["women", "woman"], ["families", "family"], ["person-days", "person-day"], ["ha·yr", "ha·yr"], ["kg", "kg"], ["tCO2e", "tCO2e"], ["m²", "m²"], ["FTE", "FTE"], ["vaccinations", "vaccination"]];
  for (const [a, b] of cases) assert.equal(singularUnit(a), b);
});
