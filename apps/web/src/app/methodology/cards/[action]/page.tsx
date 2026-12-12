import { notFound } from "next/navigation";
import { ACTION_WEIGHTS, ACTION_WEIGHTS_V02, CARDS_V02 } from "@rb/impact-engine";
import { singularUnit } from "../../../../lib/unit-label";
import { AREA_CHIP, AREA_ICON } from "../../../../lib/impact-facts";
import { BackLink } from "../../../../components/impact/parts";
import Link from "next/link";
import { FeedbackButton } from "../../../../components/feedback/FeedbackButton";
import { Icon, type IconName } from "../../../../components/ui/Icon";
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
  return { title: c ? `${c.title}: weight card` : "Weight card", alternates: c ? { canonical: `/methodology/cards/${encodeURIComponent(action)}` } : undefined };
}

// One card per action (methodology v0.2). Numbers come from the engine tables.
export default async function Card({ params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (!Object.hasOwn(ACTION_WEIGHTS_V02, action)) notFound();
  const w = ACTION_WEIGHTS_V02[action];
  const c = CARDS_V02[action];
  const v1 = ACTION_WEIGHTS[action];
  const others = Object.keys(ACTION_WEIGHTS_V02).filter((k) => k !== action && ACTION_WEIGHTS_V02[k].domain === w.domain);
  const sourced = w.aw.status === "sourced";
  // Icon rows of the main column: label, text, icon.
  const rows: [string, React.ReactNode, IconName][] = [
    ...(w.parked ? ([["Kept aside", `${w.parked}. Stays in the table; scores 0 in the Community layer.`, "pause"]] as [string, string, IconName][]) : []),
    ["What is counted", c.definition, "text"],
    ["Scored unit", `${w.scoredUnit} (input: ${w.inputUnit})`, "ruler"],
    ["What the weight stands for", c.represents, "layers"],
    ["Anchor", c.anchor, "doc"],
    ["Source and status", `${STATUS[w.aw.status]}. Source: ${w.aw.source}`, "book"],
    ...(w.s ? ([["Survival factor S", `${w.s.value}, ${STATUS[w.s.status]}. Source: ${w.s.source}`, "sprout"]] as [string, string, IconName][]) : []),
    [
      "Factors",
      `SM (area factor): ${w.areaFactor ? "yes" : "no, 1"}. ESM: ${w.domain === "environment" ? "1 to 1.3, set by a validator" : "no, 1"}. Area coefficient k: 1 (areas are not compared).`,
      "sliders",
    ],
    ["Proof that fits", c.evidence, "camera"],
    ["UN goals", w.sdg.join(", "), "globe"],
  ];

  return (
    <main className="page-wrap sc">
      <BackLink href={`/methodology?area=${w.domain}#weights`}>Weights</BackLink>
      <div className="flex items-center gap-3.5">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-raised">
          <Icon name={AREA_ICON[w.domain]} className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <p className="text-[0.9375rem] text-muted">{AREA_CHIP[w.domain]}, weight card, v0.2</p>
          <h1 className="!text-[1.75rem] leading-tight">{c.title}</h1>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-8">
        <div className="order-2 flex min-w-0 flex-col gap-5 lg:order-none">
          <ul className="card px-4 py-1">
            {rows.map(([k, v, icon]) => (
              <li key={k} className="grid grid-cols-[44px_minmax(0,1fr)] items-start gap-3 border-t border-line py-3 first:border-t-0">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-raised text-ok">
                  <Icon name={icon} className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <b className="block font-semibold leading-tight">{k}</b>
                  <span className="block text-[0.9375rem] leading-snug text-muted [overflow-wrap:anywhere]">{v}</span>
                </div>
              </li>
            ))}
          </ul>
          <details className="card group" open>
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 [&::-webkit-details-marker]:hidden">
              <Icon name="flag" className="h-5 w-5" />
              <span className="flex-1 text-lg">Open questions for experts</span>
              <span className="text-muted">{c.questions.length}</span>
              <Icon name="down" className="h-5 w-5 transition-transform group-open:rotate-180" />
            </summary>
            <ol className="list-decimal space-y-2 px-4 pb-2 pl-9 pr-4 text-[0.9375rem]">
              {c.questions.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ol>
            <div className="px-4 pb-4 pt-2">
              <FeedbackButton label="Comment on this weight" icon="chat" topic="other" />
            </div>
          </details>
          {(c.rubric || w.iris) && (
            <details className="card group">
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 [&::-webkit-details-marker]:hidden">
                <Icon name="globe" className="h-5 w-5" />
                <span className="flex-1 text-lg">Impact rubric and IRIS+ IDs</span>
                <span className="text-muted">{(c.rubric ? 1 : 0) + (w.iris ? 1 : 0)} rows</span>
                <Icon name="down" className="h-5 w-5 transition-transform group-open:rotate-180" />
              </summary>
              <dl className="px-4 pb-4 text-[0.9375rem]">
                {w.iris && (
                  <div className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-3 border-t border-line py-2.5">
                    <dt>IRIS+ metric IDs</dt>
                    <dd className="text-muted [overflow-wrap:anywhere]">{w.iris.join(", ")} (IRIS+ by the GIIN)</dd>
                  </div>
                )}
                {c.rubric && (
                  <div className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-3 border-t border-line py-2.5">
                    <dt>Five Dimensions rubric</dt>
                    <dd className="text-muted">depth {c.rubric[0]}, duration {c.rubric[1]}, vulnerability {c.rubric[2]} (1 to 3 each; a proposal for review)</dd>
                  </div>
                )}
              </dl>
            </details>
          )}
        </div>
        <aside className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
          <div className="card order-1 flex items-start justify-between gap-3 p-4 lg:order-none">
            <div>
              <span className="text-[0.9375rem] text-muted">Weight</span>
              <b className="block text-[1.5rem] font-normal leading-tight">
                {w.aw.value} per {singularUnit(w.scoredUnit)}
              </b>
            </div>
            <span className={`badge ${sourced ? "badge-ok" : "badge-gold"} shrink-0`}>
              <Icon name={sourced ? "check" : "alert"} className="ic-sm" />
              {w.aw.status}
            </span>
          </div>
          <div className="card order-1 p-4 text-[0.9375rem] leading-snug lg:order-none">
            <span className="text-muted">Calculation</span>
            <p className="mt-1 [overflow-wrap:anywhere]">{c.calc}</p>
          </div>
          {v1 && (
            <div className="card order-3 flex items-center gap-3 px-4 py-3 lg:order-none">
              <Icon name="clock" className="h-5 w-5" />
              <span className="flex-1">Value in v0.1</span>
              <span className="text-muted">
                {v1.aw} per {singularUnit(v1.unit)}
              </span>
            </div>
          )}
          {others.length > 0 && (
            <div className="order-3 lg:order-none">
              <p className="mb-2 text-[0.9375rem] text-muted">Other {AREA_CHIP[w.domain]} weights</p>
              <ul className="card px-4 py-1">
                {others.map((k) => (
                  <li key={k} className="border-t border-line first:border-t-0">
                    <Link href={`/methodology/cards/${k}`} className="flex min-h-12 items-center gap-3">
                      <span className="flex-1 leading-tight">{CARDS_V02[k].title}</span>
                      <span className="text-sm text-muted">
                        {ACTION_WEIGHTS_V02[k].aw.value} per {singularUnit(ACTION_WEIGHTS_V02[k].scoredUnit)}
                      </span>
                      <Icon name="chev" className="h-4 w-4" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}
