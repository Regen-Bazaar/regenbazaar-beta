"use client";

import type { IVResultV02, ProofFlag, ProofLevel } from "@rb/impact-engine";
import { COST_CATEGORIES, actionLabel, actionPhrase, costToUsd, labourCheck, type CostDeclaration } from "@rb/impact-engine";
import { Icon } from "../../components/ui/Icon";
import { PlaceMap } from "../../components/ui/PlaceMap";
import { fmt } from "../../lib/impact-view";
import { impactFacts } from "../../lib/impact-facts";
import { aiReadLabel } from "../../lib/review-marks";

type Action = { actionType: string; quantity: number; unit: string; areaHa?: number; survivalRate?: number };
export type ProofCheck = { url: string; checkedAt: string; sha256?: string; flags: ProofFlag[]; error?: string };

export type SubmissionV02 = {
  id: string;
  ivResult: IVResultV02 | null;
  extractedActions: Action[] | null;
  context: {
    country?: string;
    ecosystem?: string;
    adjacentToHabitat?: boolean;
    esm?: number;
    periodStart?: string;
    periodEnd?: string;
    aiActions?: Action[];
    submitterEdited?: boolean;
    aiRead?: string; // which reader produced aiActions: ai | fallback_error | fallback_empty | not_configured
    cost?: CostDeclaration;
  } | null;
  location: { lat: number; lon: number; ecosystem?: string } | null;
  proofLinks: string[] | null;
  proofChecks: ProofCheck[] | null;
  proofLevel: string | null;
  registryDeclaration: { standard: string; serial?: string } | null;
  esmSuggestion?: { esm: number; matches: { id: string; name: string; esm: number; attribution: string }[] } | null;
};

export interface ReviewChoice {
  proofLevel: ProofLevel | "";
  esm: string;
}

export const ESM_OPTIONS = ["1.0", "1.1", "1.2", "1.3"] as const;
const actionText = (a: Action) => actionPhrase(a, (n) => fmt(n, 2));

/** Number tiles of the claim: "3,000 mangroves, 1.2 ha". */
export function FactTiles({ s }: { s: SubmissionV02 }) {
  const facts = impactFacts(s.ivResult);
  if (!facts.length) return null;
  return (
    <div className="vf-tiles">
      {facts.slice(0, 6).map((f) => (
        <div key={f.actionType} className="vf-tile">
          <Icon name={f.icon} />
          <b className="num">{f.num}</b>
          <span>{f.noun}</span>
        </div>
      ))}
    </div>
  );
}

/** The marks under the claim: how the text was read and whether the creator changed it, engine flags, registry. */
export function ClaimMarks({ s }: { s: SubmissionV02 }) {
  const c = s.context ?? {};
  const flags = s.ivResult?.flags ?? [];
  const label = aiReadLabel(c.aiRead);
  return (
    <div className="flex flex-col gap-2">
      <div className="vf-marks">
        {c.aiActions && (
          <span className={`mark ${c.submitterEdited ? "mark-warn" : ""} !whitespace-normal`}>
            <Icon name={c.submitterEdited ? "edit" : "check"} />
            {c.submitterEdited ? "The impact creator changed the reading of the text" : "The impact creator confirmed the reading of the text"}
          </span>
        )}
        <span className={`mark ${flags.length ? "mark-warn" : ""}`}>
          <Icon name={flags.length ? "alert" : "check"} />
          {flags.length ? `${flags.length} scoring flag${flags.length > 1 ? "s" : ""}` : "no scoring flags"}
        </span>
        <span className="mark mark-warn">
          <Icon name="doc" />
          {s.registryDeclaration ? `registered: ${s.registryDeclaration.standard.replace(/_/g, " ")}${s.registryDeclaration.serial ? ` #${s.registryDeclaration.serial}` : ""}` : "not registered elsewhere"}
        </span>
      </div>
      {flags.length > 0 && (
        <ul className="vf-sub !mt-0 space-y-0.5">
          {flags.map((f, i) => (
            <li key={i}>
              {f.actionType ? `${actionLabel(f.actionType)}: ` : ""}
              {f.detail}
            </li>
          ))}
        </ul>
      )}
      {c.aiActions && (
        <details>
          <summary className="textlink cursor-pointer !min-h-0 text-sm">
            {label.title}: compare with the impact creator&apos;s final list
          </summary>
          <div className="mt-2 grid gap-3 rounded-xl bg-raised p-3 text-[0.9375rem] sm:grid-cols-2">
            <div>
              <div className="field-label !mb-1 text-sm">{c.aiRead === "ai" ? "AI reading" : c.aiRead ? "Keyword parser reading" : "Automatic reading"}</div>
              {c.aiActions.map((a, i) => (
                <div key={i}>{actionText(a)}</div>
              ))}
            </div>
            <div>
              <div className="field-label !mb-1 text-sm">Scored: the impact creator&apos;s final list</div>
              {(s.extractedActions ?? []).map((a, i) => (
                <div key={i}>{actionText(a)}</div>
              ))}
            </div>
          </div>
        </details>
      )}
    </div>
  );
}

/** Site: the exact pin (validators only), links to outside maps, environmental sensitivity. */
export function SiteSection({ s, choice, onChoice, environment }: { s: SubmissionV02; choice: ReviewChoice; onChoice: (c: ReviewChoice) => void; environment: boolean }) {
  const c = s.context ?? {};
  const loc = s.location;
  const esm = choice.esm || (c.esm ? c.esm.toFixed(1) : "");
  return (
    <section id="site" className="vf-sec" aria-labelledby="site-h">
      <h2 id="site-h">Site</h2>
      {loc ? (
        <>
          <PlaceMap
            center={{ lat: loc.lat, lon: loc.lon }}
            mode="pin"
            zoom={14}
            caption={`exact point: ${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)}`}
            label="Map: the exact point the impact creator set"
            className="h-[220px] lg:h-[280px]"
            fallback={
              <p className="hint">
                <Icon name="pin" />
                <span>
                  The map did not load. Exact point {loc.lat.toFixed(5)}, {loc.lon.toFixed(5)}.
                </span>
              </p>
            }
          />
          <div className="flex flex-wrap gap-x-4">
            <a className="textlink" href={`https://www.google.com/maps/@?api=1&map_action=map&center=${loc.lat},${loc.lon}&zoom=16&basemap=satellite`} target="_blank" rel="noopener noreferrer">
              <Icon name="globe" />
              Satellite
            </a>
            <a className="textlink" href={`https://www.openstreetmap.org/?mlat=${loc.lat}&mlon=${loc.lon}#map=15/${loc.lat}/${loc.lon}`} target="_blank" rel="noopener noreferrer">
              <Icon name="pin" />
              OpenStreetMap
            </a>
            <a className="textlink" href="https://www.globalmangrovewatch.org/" target="_blank" rel="noopener noreferrer">
              <Icon name="sprout" />
              Global Mangrove Watch
            </a>
            <a className="textlink" href="https://allencoralatlas.org/atlas/" target="_blank" rel="noopener noreferrer">
              <Icon name="wave" />
              Allen Coral Atlas
            </a>
          </div>
          <p className="vf-sub !mt-0">
            {(c.ecosystem ?? loc.ecosystem ?? "No ecosystem given").replace(/_/g, " ")}
            {c.adjacentToHabitat ? ", joins existing habitat" : ""}. For the two atlases paste the coordinates.
          </p>
        </>
      ) : (
        <div className="note">
          <Icon name="pin" />
          <div>
            <b>No pin on the map</b>
            The impact creator set no place. Country: {c.country ?? "not given"}.
          </div>
        </div>
      )}
      {environment && (
        <div>
          <span className="field-label">Environmental sensitivity</span>
          <div className="chips" role="group" aria-label="Environmental sensitivity">
            {ESM_OPTIONS.map((v) => (
              <button key={v} type="button" className="chip" aria-pressed={esm === v} onClick={() => onChoice({ ...choice, esm: v })}>
                {v}
              </button>
            ))}
          </div>
          <p className="hint">
            <Icon name="spark" />
            <span>
              {s.esmSuggestion
                ? `Suggested ${s.esmSuggestion.esm.toFixed(1)}${
                    s.esmSuggestion.matches.length
                      ? `: the site is inside ${s.esmSuggestion.matches.map((m) => `${m.name} (${m.attribution})`).join(", ")}`
                      : ": no sensitive layer at this point"
                  }. Check the map before confirming.`
                : "No map suggestion (no pin or no layer data). 1.3 when the site is inside mangrove, reef or intact forest."}
              {!esm ? " Not confirmed: 1.0 is used." : ""}
            </span>
          </p>
        </div>
      )}
    </section>
  );
}

/** Score by action: the Impact Value lines, with the factors in small text. */
export function ScoreSection({ s }: { s: SubmissionV02 & { ivValue: string | null } }) {
  const iv = s.ivResult;
  if (!iv) return null;
  return (
    <section id="score" className="vf-sec" aria-labelledby="score-h">
      <div>
        <h2 id="score-h">Score by action</h2>
        <p className="vf-sub">Impact Value {fmt(Number(s.ivValue ?? 0))}, methodology v0.2</p>
      </div>
      <div className="card vf-table !mt-0">
        {iv.breakdown.map((b) => (
          <div key={b.actionType} className="vf-row vf-kv">
            <div className="min-w-0">
              <a href={`/methodology/cards/${b.actionType}`} target="_blank" rel="noopener noreferrer" className="hover:text-accent">
                {actionLabel(b.actionType)}
                {b.lines > 1 ? ` (${b.lines} lines)` : ""}
              </a>
              <div className="font-mono text-xs text-subtle">
                {fmt(b.units, 2)} {b.scoredUnit} × AW {b.aw} ({b.awStatus}) · SM {b.sm} · ESM {b.esm} · S {b.s}
              </div>
            </div>
            <b className="tabular-nums">{fmt(b.raw, 2)}</b>
          </div>
        ))}
      </div>
      {iv.domainScores.length > 1 && (
        <p className="vf-sub !mt-0">
          By area: {iv.domainScores.map((d) => `${d.domain.replace(/_/g, " ")} ${fmt(d.score)}`).join(", ")}
        </p>
      )}
    </section>
  );
}

/** What it took: declared time and money, the minimum wage reference, how much it raises the price. */
export function CostSection({ cost, country }: { cost?: CostDeclaration; country?: string }) {
  return (
    <section id="cost" className="vf-sec" aria-labelledby="cost-h">
      <h2 id="cost-h">What it took</h2>
      {!cost ? (
        <p className="vf-sub !mt-0">No cost declared: the cost coefficient stays 1.0.</p>
      ) : (
        <CostRows cost={cost} country={country} />
      )}
    </section>
  );
}

function CostRows({ cost, country }: { cost: CostDeclaration; country?: string }) {
  const usd = costToUsd(cost);
  const check = labourCheck(cost, country);
  const warn = check.ratio !== null && (check.ratio > 3 || check.ratio < 1);
  const money = COST_CATEGORIES.filter((k) => cost.spent[k]).map((k) => `${k} ${fmt(cost.spent[k]!, 2)}`).join(", ");
  return (
    <>
      <div className="card vf-table !mt-0">
        <div className="vf-row vf-kv">
          <div className="min-w-0">
            {fmt(cost.volunteerHours, 1)} volunteer hours at {fmt(cost.hourlyValue, 2)} {cost.currency}
            <div className={`text-sm ${warn ? "text-accent" : "text-subtle"}`}>
              {check.reference
                ? `Minimum wage in ${country}: ${fmt(check.reference.hourly, 2)} ${check.reference.currency}/h${check.ratio !== null ? `; declared ${check.ratio} times (${check.note})` : ` (${check.note})`}`
                : `No minimum wage reference (${check.note})`}
            </div>
          </div>
          <b>{usd ? `$${fmt(usd.labourUsd, 2)}` : "?"}</b>
        </div>
        <div className="vf-row vf-kv">
          <div className="min-w-0">{money ? `${money} ${cost.currency}` : "No money spent"}</div>
          <b>{usd ? `$${fmt(usd.spentUsd, 2)}` : "?"}</b>
        </div>
        <div className="vf-row vf-kv">
          <div className="min-w-0">In total</div>
          <b>{usd ? `$${fmt(usd.totalUsd, 2)}` : `no rate for ${cost.currency}`}</b>
        </div>
      </div>
      <p className="hint">
        <Icon name="alert" />
        <span>The cost can raise the price by up to 50%. A declared rate may be above the minimum wage shown here.</span>
      </p>
    </>
  );
}
