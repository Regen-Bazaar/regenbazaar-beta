import type { Metadata } from "next";
import {
  ACTION_WEIGHTS_V02,
  AREA_FACTOR_TIERS,
  DOMAIN_K,
  ESM_MAX,
  ESM_MIN,
  MAX_ACTION_QUANTITY_V02,
  MAX_CREDITED_YEARS,
  PRICE_RATE_PER_IV,
  PRICE_RATE_USD_PER_IV,
  PROOF_FACTORS,
  PROOF_REQUIREMENTS,
  TABLES_VERSION,
  TABLES_VERSION_V02,
  type ImpactDomain,
  type ProofLevel,
  type SourceStatus,
} from "@rb/impact-engine";
import Link from "next/link";
import { actionLabel } from "@rb/impact-engine";
import { singularUnit } from "../../lib/unit-label";
import { DOMAIN_KEYS } from "../../lib/impact-view";
import { AREA_CHIP, AREA_ICON, isArea } from "../../lib/impact-facts";
import { Icon, type IconName } from "../../components/ui/Icon";
import "./scoring.css";

export const metadata: Metadata = {
  title: "How impact is scored",
  description:
    "How Regen Bazaar scores impact (methodology v0.2, Community layer): physical units, a score in each area, proof levels, sources for every weight. The AI reads the text; it never scores.",
};

const SOURCES: [string, string][] = [
  ["Bernal, Murray, Pearson 2018, Carbon Balance and Management: planted mangrove sequestration, Table 2", "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC6246754/"],
  ["IPCC 2019 Refinement, Vol. 4 Ch. 4 Forest Land, Table 4.10; IPCC 2006 Guidelines Table 4.3", "https://www.ipcc-nggip.iges.or.jp/public/2019rf/pdf/4_Volume4/19R_V4_Ch04_Forest%20Land.pdf"],
  ["IPCC 2013 Wetlands Supplement, Ch. 4 Coastal Wetlands (cross-check)", "https://www.ipcc-nggip.iges.or.jp/public/wetlands/pdf/Wetlands_separate_files/WS_Chp4_Coastal_Wetlands.pdf"],
  ["US EPA WARM v16 (Dec 2023), plastics, Exhibit 5-3", "https://www.epa.gov/system/files/documents/2023-12/warm_containers_packaging_and_non-durable_goods_materials_v16_dec.pdf"],
  ["IFI Default Grid Factors v3.0 (UNFCCC, Dec 2021)", "https://unfccc.int/sites/default/files/resource/Harmonized_Grid_Emission_factor_data_set.xlsx"],
  ["Gold Standard Safe Drinking Water Supply methodology", "https://globalgoals.goldstandard.org/standards/429_V1.0_EE_SWS_Emission-reductions-from-Safe-Drinking-Water-Supply.pdf"],
  ["Boström-Einarsson et al. 2020, PLoS ONE: coral restoration survival", "https://doi.org/10.1371/journal.pone.0226631"],
  ["Bourgeois et al. 2024, Science Advances: planted mangrove biomass", "https://doi.org/10.1126/sciadv.adk5430"],
  ["Haddad et al. 2015, Science Advances: habitat fragmentation", "https://doi.org/10.1126/sciadv.1500052"],
  ["WOAH Terrestrial Code Ch. 7.7, dog population management", "https://www.woah.org/fileadmin/Home/eng/Health_standards/tahc/2023/chapitre_aw_stray_dog.pdf"],
  ["IUCN/SSC Guidelines for Reintroductions 2013", "https://portals.iucn.org/library/node/10386"],
  ["WHO/UNICEF JMP drinking water service ladder (SDG 6.1.1)", "https://washdata.org/monitoring/drinking-water"],
];

// Open data layers for the environmental sensitivity suggestion (commercial use allowed with attribution).
const DATA_LAYERS: [string, string, string][] = [
  ["Global Mangrove Watch", "CC BY 4.0", "https://www.globalmangrovewatch.org/"],
  ["Allen Coral Atlas", "CC BY 4.0", "https://allencoralatlas.org/"],
  ["RESOLVE Ecoregions 2017", "CC BY 4.0", "https://ecoregions.appspot.com/"],
  ["Hansen / UMD Global Forest Change", "CC BY 4.0", "https://glad.earthengine.app/view/global-forest-change"],
  ["ESA WorldCover", "CC BY 4.0", "https://esa-worldcover.org/"],
  ["WRI Aqueduct", "CC BY 4.0", "https://www.wri.org/aqueduct"],
  ["WorldPop", "CC BY 4.0", "https://www.worldpop.org/"],
  ["OpenStreetMap contributors (own extract)", "ODbL", "https://www.openstreetmap.org/copyright"],
];

const STATUS_LABEL: Record<SourceStatus, string> = { sourced: "sourced", derived: "derived", assumption: "assumption" };

const TOC: [string, string][] = [
  ["what", "What it is"],
  ["how", "How it works"],
  ["weights", "Weights"],
  ["proof", "Proof levels"],
  ["price", "Price"],
  ["decleanup", "DeCleanup"],
  ["detail", "More detail"],
  ["sources", "Sources"],
];

const STEPS: [IconName, string, string][] = [
  ["text", "Description", "plain words"],
  ["list", "Actions", "read by AI, checked by the impact creator"],
  ["ruler", "Units", "ha, kg, people"],
  ["seal", "Scores", "one per area"],
  ["wallet", "Price", "with proof and costs"],
];

const PROOF_ROWS: { level: ProofLevel; n: number; name: string; group: string }[] = [
  { level: "P1", n: 1, name: "Public trace", group: "Basic verification" },
  { level: "P2", n: 2, name: "Dated and placed", group: "Basic verification" },
  { level: "P3", n: 3, name: "Confirmed by a second party", group: "Independent confirmation" },
  { level: "P4", n: 4, name: "Measured by a third party", group: "Independent confirmation" },
];

function Disc({ icon, title, meta, children }: { icon: IconName; title: string; meta?: string; children: React.ReactNode }) {
  return (
    <details className="sc-disc">
      <summary>
        <Icon name={icon} />
        <b>{title}</b>
        {meta ? <span className="sc-meta">{meta}</span> : <span />}
        <Icon name="down" className="sc-chev" />
      </summary>
      <div className="sc-body">{children}</div>
    </details>
  );
}

function Pairs({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="sc-pairs">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Ticks({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="sc-ticks">
      {items.map((t, i) => (
        <li key={i}>
          <Icon name="check" />
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function Methodology({ searchParams }: { searchParams: Promise<{ area?: string }> }) {
  const sp = await searchParams;
  const byDomain = new Map<ImpactDomain, [string, (typeof ACTION_WEIGHTS_V02)[string]][]>();
  for (const [k, w] of Object.entries(ACTION_WEIGHTS_V02)) {
    if (!w.parked) byDomain.set(w.domain, [...(byDomain.get(w.domain) ?? []), [k, w]]);
  }
  const parked = Object.entries(ACTION_WEIGHTS_V02).filter(([, w]) => w.parked);
  const areas = DOMAIN_KEYS.filter((d) => byDomain.has(d));
  const area: ImpactDomain = isArea(sp.area) && byDomain.has(sp.area) ? sp.area : areas[0];
  const total = [...byDomain.values()].reduce((n, x) => n + x.length, 0);
  const k = Object.values(DOMAIN_K)[0].value;

  // The price example: one impact, its numbers put through the published factors.
  const EX_IV = 56.6;
  const exPrice = EX_IV * PRICE_RATE_USD_PER_IV.value * PROOF_FACTORS.P2;

  return (
    <main className="page-wrap sc">
      <h1>How impact is scored</h1>
      <div className="sc-cols">
        <nav aria-label="On this page" className="sc-toc">
          {TOC.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="chip">
              {label}
            </a>
          ))}
        </nav>
        <div className="sc-main">
          <section id="what" className="sc-sec">
            <div className="card sc-lead">
              <span className="medal">
                <Icon name="seal" />
              </span>
              <div>
                <b>Impact Value is Regen Bazaar&apos;s own index</b>
                <span>Version v0.2, Community layer, tables {TABLES_VERSION_V02}. Used inside one impact area; areas are not compared.</span>
              </div>
            </div>
            <p className="hint">
              <Icon name="alert" />
              Weights marked &quot;assumption&quot; are our own judgement and wait for an expert review. Work registered with a carbon standard is declared
              with its serial number, so it is not counted twice.
            </p>
          </section>

          <section id="how" className="sc-sec">
            <h2>How it works</h2>
            <ol className="sc-steps">
              {STEPS.map(([icon, title, text]) => (
                <li key={title}>
                  <span className="icbox">
                    <Icon name={icon} />
                  </span>
                  <span>
                    <b>{title}</b>
                    {text}
                  </span>
                </li>
              ))}
            </ol>
            <div className="card sc-formula">
              <p>score in an area = Σ units × AW × SM × ESM × S</p>
              <p>Impact Value = Σ area scores × k</p>
              <p>price = Impact Value × rate × P × E</p>
            </div>
            <div className="card sc-card">
              <Pairs
                rows={[
                  ["AW", "weight of the action, from its card"],
                  ["SM", "area factor, small patches count less"],
                  ["ESM", `sensitivity of the site, ${ESM_MIN} to ${ESM_MAX}`],
                  ["S", "share that survived"],
                  ["k", `area coefficient, all equal to ${k}`],
                  ["P", `proof level factor, ${PROOF_FACTORS.P1} to ${PROOF_FACTORS.P4}`],
                  ["E", "cost factor, 1 to 1.5"],
                ]}
              />
            </div>
            <p className="hint">
              <Icon name="alert" />
              A unit that cannot be converted scores 0 and is shown to the validator. Actions kept aside score 0 in this layer. One Environment point is
              one tonne of CO2 equivalent.
            </p>
            <p className="hint">
              <Icon name="check" />
              The same description and the same table version always give the same number. The AI reads the text and lists the actions; it never scores. The
              impact creator checks that list, the validator sees both. The description is treated as data, so instructions hidden in it are ignored.
            </p>
          </section>

          <section id="weights" className="sc-sec">
            <h2>
              Weights <small>{total} actions, each with a card</small>
            </h2>
            <div className="chips">
              {areas.map((d) => (
                <Link key={d} href={`/methodology?area=${d}#weights`} scroll={false} className="chip" aria-current={d === area ? "true" : undefined}>
                  <Icon name={AREA_ICON[d]} />
                  {AREA_CHIP[d]}
                </Link>
              ))}
            </div>
            <div className="card sc-card">
              {(byDomain.get(area) ?? []).map(([key, w]) => (
                <Link key={key} href={`/methodology/cards/${key}`} className="kv">
                  <Icon name={AREA_ICON[w.domain]} />
                  <span>
                    <b className="font-normal">{actionLabel(key)}</b>
                    <span className="label">{STATUS_LABEL[w.aw.status]}</span>
                  </span>
                  <span className="v sc-val">
                    {w.aw.value} <span>per {singularUnit(w.scoredUnit)}</span>
                    <Icon name="chev" />
                  </span>
                </Link>
              ))}
            </div>
            <p className="hint">
              <Icon name="doc" />
              Sourced: a cited table. Derived: our arithmetic on a cited table. Assumption: needs checking. Each card gives the definition, the anchor, the
              calculation and the open questions.
            </p>
          </section>

          <section id="proof" className="sc-sec">
            <h2>Proof levels</h2>
            <div className="card sc-card">
              {["Basic verification", "Independent confirmation"].map((g) => (
                <div key={g}>
                  <p className="sc-group">{g}</p>
                  {PROOF_ROWS.filter((r) => r.group === g).map((r) => (
                    <div key={r.level} className="kv">
                      <span className="sc-n">{r.n}</span>
                      <span>
                        {r.name}
                        <span className="label">{PROOF_REQUIREMENTS[r.level]}</span>
                      </span>
                      <span className="v">× {PROOF_FACTORS[r.level].toFixed(1)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <p className="hint">
              <Icon name="shield" />
              A validator sets the level. It changes the price, never the Impact Value. Text without proof is not listed. Our server keeps a copy of each
              link with its date; automatic checks compare dates, numbers and place with the description and only raise flags. The factors are a pilot
              hypothesis.
            </p>
          </section>

          <section id="price" className="sc-sec">
            <h2>
              Price <small>an example</small>
            </h2>
            <div className="card sc-card">
              <div className="kv">
                <Icon name="seal" />
                <span>Impact Value, the main weight</span>
                <span className="v">{EX_IV}</span>
              </div>
              <div className="kv">
                <Icon name="wallet" />
                <span>Rate per point, for now</span>
                <span className="v">${PRICE_RATE_USD_PER_IV.value}</span>
              </div>
              <div className="kv">
                <Icon name="shield" />
                <span>Proof level 2</span>
                <span className="v">× {PROOF_FACTORS.P2}</span>
              </div>
              <div className="kv">
                <Icon name="clock" />
                <span>Costs the impact creator declared, up to × 1.5</span>
                <span className="v">× 1</span>
              </div>
              <div className="kv">
                <Icon name="grid" />
                <span>All 100 editions</span>
                <span className="v">${exPrice.toFixed(2)}</span>
              </div>
            </div>
            <p className="hint">
              <Icon name="wallet" />
              Costs can raise the price by half at most and never replace the impact: the impact creator can declare volunteer hours, the value of an hour and
              money spent on materials, transport, equipment, food and paid services. The minimum wage shown to the validator is a reference. The cap of
              one half belongs to this version and is not calibrated yet.
            </p>
            <p className="hint">
              <Icon name="token" />
              Sales are paid in a dollar stablecoin: USDC on Arbitrum and Celo, USDG on Robinhood Chain. Impacts scored with
              the earlier method keep Impact Value × {PRICE_RATE_PER_IV} in the sale currency.
            </p>
          </section>

          <section id="decleanup" className="sc-sec">
            <h2>Cleanups from DeCleanup</h2>
            <div className="card sc-card">
              <Pairs
                rows={[
                  [
                    "DeCleanup",
                    "verifies the cleanup itself: that it took place and what was collected, with the before and after photos as part of the check; the approval is written on Celo, or on Base for cleanups recorded there",
                  ],
                  [
                    "Regen Bazaar",
                    "reads that approval from the chain and checks that the impact creator's wallet submitted the cleanup, or owns the Safe that did, and that neither the cleanup nor its photos are listed here already",
                  ],
                  ["Kilograms", "the amount the organiser reported in DeCleanup's impact form, which is part of what DeCleanup verifies"],
                  [
                    "Proof level",
                    `a cleanup DeCleanup has verified fits level 1, which multiplies the price by ${PROOF_FACTORS.P1}. Level 2 needs a checked date and place. Level 3 needs the amount confirmed: a photo of all the bags or of the scale that DeCleanup's verifier accepted. The validator decides`,
                  ],
                  ["Sale", "on Celo (during the beta on Celo Sepolia, a test network); 2.5% of each sale goes to DeCleanup as partner and 2.5% to the platform"],
                ]}
              />
            </div>
            <p className="hint">
              <Icon name="lock" />
              One cleanup can be listed once, even if the impact is later withdrawn. A cleanup may have had its costs repaid by
              DeCleanup&apos;s community fund; that is not a sale of the impact.
            </p>
          </section>

          <section id="detail" className="sc-sec">
            <h2>More detail</h2>
            <div className="card sc-card sc-discs">
              <Disc icon="ruler" title="Units and conversions" meta="4 rules">
                <Pairs
                  rows={[
                    ["Trees, mangroves", "hectares per monitored year, from the area or planting density; a count alone scores no carbon"],
                    ["Hectares restored", `hectares per monitored year, ${MAX_CREDITED_YEARS} years at most`],
                    ["Tonnes, grams, pounds", "kg"],
                    ["m², acres, rai", "ha; 1 rai is 0.16 ha"],
                  ]}
                />
                <p className="hint">
                  <Icon name="alert" />A unit that cannot be converted, such as “bags” for kg, scores 0 and is shown to the validator.
                </p>
              </Disc>
              <Disc icon="sliders" title="Area, sensitivity and survival factors" meta="SM, ESM, S">
                <Pairs
                  rows={[
                    [
                      "SM, area",
                      `${AREA_FACTOR_TIERS.map((t) => `from ${t.minHa} ha × ${t.factor.value}`).join(", ")}; × 1 when the site joins existing habitat. Counted on the impact's total area for that action, for area-based ecosystem actions only. Small isolated patches hold less biodiversity (Haddad et al. 2015); bigger sites get no bonus per hectare.`,
                    ],
                    ["ESM, sensitivity", `${ESM_MIN} to ${ESM_MAX}, environment only; a validator checks the site on open maps (mangroves, reefs, forest) and sets it. Until then, 1.`],
                    [
                      "S, survival",
                      `coral × ${ACTION_WEIGHTS_V02.coral_planted.s!.value} (Boström-Einarsson et al. 2020); mangroves by the measured share, × ${ACTION_WEIGHTS_V02.mangroves_planted.s!.value} by default (from Bourgeois et al. 2024)`,
                    ],
                  ]}
                />
              </Disc>
              <Disc icon="grid" title="Area coefficients" meta={`all equal to ${k}`}>
                <p>
                  Impact areas are not compared at this stage: each area is scored in its own physical units, and the six coefficients are all {k}.
                </p>
              </Disc>
              <Disc icon="flag" title="Double counting and gaming" meta="8 rules">
                <Ticks
                  items={[
                    "Lines of the same action are added up before scoring, so splitting an impact changes nothing.",
                    "Area and tree count of one planting: the area counts, the count is evidence.",
                    "Work registered with a carbon standard (declared serial number) scores no carbon here.",
                    "Recycled plastic adds only its carbon benefit when collection is also reported.",
                    "Workshops score 0 when participants are counted; meals and family support for the same families count once.",
                    "Volunteers are an input and score 0. Wildlife releases need justification and monitoring (IUCN/SSC 2013).",
                    `One action is capped at ${MAX_ACTION_QUANTITY_V02.toLocaleString("en-US")} units; carbon at ${MAX_CREDITED_YEARS} monitored years.`,
                    "Nothing the impact creator types raises a factor: sensitivity and proof level are set by a validator.",
                  ]}
                />
              </Disc>
              <Disc icon="globe" title="Alignment with IRIS+ and SDGs">
                <p>
                  Unit definitions are mapped to IRIS+ metric IDs (IRIS+ by the GIIN, cited with attribution) and follow the Five Dimensions of Impact. A UN
                  goal tag means “contributes to”; the goals&apos; own indicators are country-level.
                </p>
              </Disc>
              <Disc icon="clock" title="Versions and what changed" meta="v0.1 to v0.2">
                <p>Every score keeps the methodology that produced it and is never rescored. Numbers of v0.1 and v0.2 are not compared.</p>
                <Ticks
                  items={[
                    "Time bonus and population density removed",
                    "Costs moved from the score to the price",
                    "Small patches count less; bigger sites get no bonus",
                    "Weights in physical units with sources; proof levels and double counting rules added",
                  ]}
                />
                <p className="sc-formula sc-formula-in">v0.1 ({TABLES_VERSION}): IV = Σ AW × SM × TBV × ESM × PIM × ACDM</p>
              </Disc>
              <Disc icon="lock" title="Actions kept aside" meta={`${parked.length} actions`}>
                <p>They need capital, a licence or professionals, so volunteers cannot deliver them for free. They stay in the tables for a later layer and score 0 today.</p>
                <Pairs rows={parked.map(([key, w]) => [actionLabel(key), String(w.parked)])} />
              </Disc>
            </div>
          </section>

          <section id="sources" className="sc-sec">
            <h2>Sources</h2>
            <div className="card sc-card sc-discs">
              <Disc icon="doc" title="Scientific sources" meta={`${SOURCES.length} links`}>
                <ul className="sc-links">
                  {SOURCES.map(([label, href]) => (
                    <li key={href}>
                      <a href={href} target="_blank" rel="noopener noreferrer" className="textlink">
                        <Icon name="link" />
                        <span>{label}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </Disc>
              <Disc icon="globe" title="Open maps used to check a site" meta={`${DATA_LAYERS.length} layers`}>
                <ul className="sc-links">
                  {DATA_LAYERS.map(([name, licence, href]) => (
                    <li key={name}>
                      <a href={href} target="_blank" rel="noopener noreferrer" className="textlink">
                        <Icon name="link" />
                        <span>
                          {name}, {licence}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
                <p className="hint">
                  <Icon name="lock" />
                  Validators check the site on these maps; an automatic lookup is planned. Databases whose terms forbid commercial use (WDPA, IUCN Red
                  List, KBA, IBAT) are not queried.
                </p>
              </Disc>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
