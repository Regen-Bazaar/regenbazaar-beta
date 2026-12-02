// Renders a markdown copy of the roadmap from src/lib/roadmap.ts (the single source).  node --import tsx scripts/roadmap-md.ts
// Prints to stdout; keep the output in the private repository, not here.
import { DONE, EXPLORING, LATER, NEXT, NOW, PART2, ROADMAP_INTRO } from "../src/lib/roadmap.ts";

const mark = ["not started", "done", "in work"];
const L: string[] = ["# Regen Bazaar roadmap", "", ROADMAP_INTRO, "", "## Done", ""];
for (const g of DONE) for (const i of g.items) L.push(`- **${g.when}${g.year ? " " + g.year : ""}:** ${i.title}. ${i.note}`);
L.push("", "## Now", "");
for (const p of NOW) {
  L.push(`### ${p.title}`, "", p.state, "");
  for (const s of p.steps) L.push(`- ${s.text} (${mark[s.state]})`);
  L.push("");
}
L.push("## Ahead", "");
for (const [label, list] of [["Next", NEXT], ["Later", LATER]] as const) {
  L.push(`### ${label}`, "");
  for (const p of list) {
    L.push(`**${p.title}.** ${p.goal}`, "");
    for (const s of p.steps) L.push(`- ${s}`);
    L.push("");
  }
}
L.push("## Part 2: companies (parked, no dates)", "", PART2.note, "");
for (const t of PART2.items) L.push(`- ${t}`);
L.push("", "## Exploring (not promised)", "");
for (const e of EXPLORING) L.push(`- ${e.text}`);
console.log(L.join("\n"));
