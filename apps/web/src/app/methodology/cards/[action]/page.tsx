import { notFound } from "next/navigation";
import { ACTION_WEIGHTS, ACTION_WEIGHTS_V02, CARDS_V02 } from "@rb/impact-engine";
import { AREA_CHIP, AREA_ICON } from "../../../../lib/impact-facts";
import { BackLink } from "../../../../components/impact/parts";
import { Icon } from "../../../../components/ui/Icon";
import "../../scoring.css";

const STATUS: Record<string, string> = {
  sourced: "sourced",
  derived: "derived (our arithmetic on a cited table)",
  assumption: "assumption (needs checking)",
};

export function generateStaticParams() {
  return Object.keys(ACTION_WEIGHTS_V02).map((action) => ({ action }));
}

export async function generateMetadata({ params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const c = Object.hasOwn(CARDS_V02, action) ? CARDS_V02[action] : undefined;
  return { title: c ? `${c.title}: weight card` : "Weight card" };
}

// One card per action (methodology v0.2). Numbers come from the engine tables.
export default async function Card({ params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (!Object.hasOwn(ACTION_WEIGHTS_V02, action)) notFound();
  const w = ACTION_WEIGHTS_V02[action];
  const c = CARDS_V02[action];
  const v1 = ACTION_WEIGHTS[action];
  const rows: [string, React.ReactNode][] = [
    ...(w.parked ? ([["Kept aside", `${w.parked}. Stays in the table; scores 0 in the Community layer.`]] as [string, string][]) : []),
    ["Definition and unit", c.definition],
    ["Scored unit", `${w.scoredUnit} (input: ${w.inputUnit})`],
    ["What the weight stands for", c.represents],
    ["Anchor", c.anchor],
    ["Calculation", c.calc],
    ["Status", `${STATUS[w.aw.status]}. Source: ${w.aw.source}`],
    ...(w.s ? ([["Survival factor S", `${w.s.value}, ${STATUS[w.s.status]}. Source: ${w.s.source}`]] as [string, string][]) : []),
    [
      "Factors",
      `SM (area factor): ${w.areaFactor ? "yes" : "no, 1"}. ESM: ${w.domain === "environment" ? "1 to 1.3, set by a validator" : "no, 1"}. Area coefficient k: 1 (areas are not compared).`,
    ],
    ...(c.rubric
      ? ([["Five Dimensions rubric", `depth ${c.rubric[0]}, duration ${c.rubric[1]}, vulnerability ${c.rubric[2]} (1 to 3 each; a proposal for review)`]] as [string, string][])
      : []),
    ["Proof that fits", c.evidence],
    ["UN goals (contributes to)", w.sdg.join(", ")],
    ...(w.iris ? ([["IRIS+ metric IDs", `${w.iris.join(", ")} (IRIS+ by the GIIN)`]] as [string, string][]) : []),
    ...(v1 ? ([["Value in v0.1", `${v1.aw} per ${v1.unit}`]] as [string, string][]) : []),
  ];

  return (
    <main className="page-wrap sc">
      <BackLink href={`/methodology?area=${w.domain}#weights`}>How impact is scored</BackLink>
      <h1>{c.title}</h1>
      <div className="sc-main">
        <div className="card sc-lead">
          <span className="icbox">
            <Icon name={AREA_ICON[w.domain]} />
          </span>
          <div>
            <b>
              {w.aw.value} per {w.scoredUnit}
            </b>
            <span>
              {AREA_CHIP[w.domain]}, weight card, v0.2. Part of Regen Bazaar&apos;s own index, Community layer.
            </span>
          </div>
        </div>
        <div className="card sc-card">
          <dl className="sc-pairs">
            {rows.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <section className="sc-sec">
          <h2>Open questions for experts</h2>
          <ul className="card sc-card sc-ticks !gap-0">
            {c.questions.map((q) => (
              <li key={q} className="border-t border-line py-3 first:border-t-0">
                <Icon name="chat" />
                <span>{q}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
