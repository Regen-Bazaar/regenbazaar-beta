"use client";

import { Fragment, useState } from "react";
import {
  ACTION_WEIGHTS_V02,
  COST_CATEGORIES,
  FX_USD,
  GRID_FACTORS,
  MIN_WAGE_REFERENCE,
  actionLabel,
  type CostCategory,
  type CostInUsd,
  type Ecosystem,
  type ExtractedActionV02,
  type ImpactDomain,
  type ScoreFlag,
} from "@rb/impact-engine";
import { Icon, type IconName } from "../ui/Icon";
import { Note } from "../ui/Note";
import { Sheet } from "../ui/Sheet";
import { PlaceMap } from "../ui/PlaceMap";
import { DOMAIN_KEYS, DOMAIN_LABEL, fmt } from "../../lib/impact-view";
import { CARBON_STANDARDS, MAX_LINKS, MAX_OTHER_ACTIONS, normalizeLink, num, type TokenizeForm } from "../../lib/tokenize/form";
import { isGalleryLink, type LinkState } from "../../lib/tokenize/links";
import { Photos } from "./Photos";
import type { PhotoRef } from "../../lib/media-limits";
import { DOMAIN_ICON, DecimalInput, Field, Hint, actionIcon, countryName, invalid } from "./parts";
import { useConnectWallet } from "../useConnectWallet";

function ConnectWalletLink() {
  const { connectAny, isPending } = useConnectWallet();
  const [none, setNone] = useState(false);
  return (
    <>
      <button type="button" className="textlink self-start" disabled={isPending} onClick={() => setNone(!connectAny())}>
        <Icon name="wallet" />
        {isPending ? "Connecting…" : "Connect wallet"}
      </button>
      {none && <span className="text-label text-subtle">No wallet found. Install a browser wallet or use a phone wallet.</span>}
    </>
  );
}

export interface StepProps {
  f: TokenizeForm;
  set: (patch: Partial<TokenizeForm>) => void;
  /** The error under a field, once the step has been tried. */
  err: (field: string) => string | undefined;
}

// ---------- 1. What you did ----------

export function StepWhat({ f, set, err, saleSymbol, connected }: StepProps & { saleSymbol: string; connected?: string }) {
  return (
    <>
      <Field
        id="desc"
        label="What did you do?"
        error={err("description")}
        hintIcon="spark"
        hint="Write it as you would tell a friend: what, how many, where, when. We list the actions from your text and you check them next."
      >
        <textarea
          id="desc"
          value={f.description}
          onChange={(e) => set({ description: e.target.value })}
          rows={5}
          placeholder="For example: in March our volunteers planted 3,000 mangroves on 1.2 hectares and collected 380 kg of waste."
          className="field"
          {...invalid("desc", err("description"))}
        />
      </Field>
      <Field id="title" label="Title" error={err("title")}>
        <input
          id="title"
          value={f.title}
          onChange={(e) => set({ title: e.target.value.slice(0, 200) })}
          placeholder="A short name for this work"
          className="field"
          {...invalid("title", err("title"))}
        />
      </Field>
      <fieldset className="card tk-box">
        <legend className="sr-only">Who gets paid</legend>
        <h2 aria-hidden="true">Who gets paid</h2>
        <Field id="org" label="Your name or organisation" icon="users" error={err("orgName")}>
          <input
            id="org"
            value={f.orgName}
            onChange={(e) => set({ orgName: e.target.value.slice(0, 100) })}
            placeholder="Foundation, community or you"
            autoComplete="organization"
            className="field"
            {...invalid("org", err("orgName"))}
          />
        </Field>
        <Field
          id="wallet"
          label={`Payout wallet, receives ${saleSymbol}`}
          icon="wallet"
          error={err("payoutWallet")}
          hint="Every sale pays this wallet directly, in the same transaction. It is the wallet you connect: you sign the impact with it before sending, so nobody can send an impact paid to a wallet they do not hold. Once the impact is approved this wallet cannot be changed. Use a regular wallet: a multisig cannot sign the impact."
        >
          <input
            id="wallet"
            value={connected ?? ""}
            readOnly
            placeholder="Connect your wallet"
            autoComplete="off"
            spellCheck={false}
            className="field"
            {...invalid("wallet", err("payoutWallet"))}
          />
        </Field>
        {!connected && <ConnectWalletLink />}
      </fieldset>
    </>
  );
}

// ---------- 2. Check actions ----------

const AREA_ACTIONS = ["trees_planted", "mangroves_planted"];
const SURVIVAL_ACTIONS = ["trees_planted", "mangroves_planted", "coral_planted"];
const ACTION_FLAGS = ["needs_area", "unit_mismatch", "needs_country", "registry_required", "double_count", "out_of_scope"];

function flagText(flag: ScoreFlag, a: ExtractedActionV02): { title: string; body: string } {
  const unit = ACTION_WEIGHTS_V02[a.actionType]?.inputUnit ?? "the unit we count";
  switch (flag.code) {
    case "unit_mismatch":
      return { title: `We cannot turn ${a.unit || "this unit"} into ${unit}`, body: `This action scores 0 until you give the number in ${unit}.` };
    case "needs_area":
      return { title: "Add the planted area", body: "Without the area or the planting density, the carbon of this planting is not counted." };
    case "needs_country":
      return { title: "Choose the country in the next step", body: "We used the lowest listed value for electricity until you do." };
    case "registry_required":
      return { title: "Kept as evidence", body: "Its carbon is counted in the registry you named, so it adds 0 to Impact Value here." };
    case "out_of_scope":
      return { title: "Kept aside in this version", body: "It stays on your page but adds 0 to the score. We have no reliable weight for it yet." };
    default:
      return { title: "Check this action", body: flag.detail };
  }
}

const ALL_ACTIONS = Object.entries(ACTION_WEIGHTS_V02).map(([type, w]) => ({ type, label: actionLabel(type), domain: w.domain, unit: w.inputUnit, parked: !!w.parked }));

/** Pick an action from our list, or describe one that is not in it. The words go to the validator and score nothing. */
function AddAction({
  open,
  onClose,
  startArea,
  onAdd,
  other,
  onOther,
}: {
  open: boolean;
  onClose: () => void;
  startArea: ImpactDomain | "";
  onAdd: (a: ExtractedActionV02) => void;
  other: string;
  onOther: (text: string) => void;
}) {
  const [q, setQ] = useState("");
  const [area, setArea] = useState<ImpactDomain | "">(startArea);
  const [words, setWords] = useState<string | null>(null);
  const needle = q.trim().toLowerCase();
  const list = ALL_ACTIONS.filter((a) => (needle ? a.label.toLowerCase().includes(needle) || a.unit.toLowerCase().includes(needle) : !area || a.domain === area));
  const close = () => {
    setQ("");
    setWords(null);
    onClose();
  };
  return (
    <Sheet open={open} onClose={close} title="Add an action">
      {words === null ? (
        <div className="tk-side" style={{ gap: 12 }}>
          <div className="tk-inp">
            <Icon name="search" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search actions" aria-label="Search actions" className="field" />
          </div>
          <div className="chips flex-wrap" role="group" aria-label="Area">
            {DOMAIN_KEYS.map((d) => (
              <button key={d} type="button" className="chip" aria-pressed={!needle && area === d} onClick={() => { setQ(""); setArea(area === d ? "" : d); }}>
                <Icon name={DOMAIN_ICON[d]} />
                {DOMAIN_LABEL[d]}
              </button>
            ))}
          </div>
          <div>
            {list.map((a) => (
              <button
                key={a.type}
                type="button"
                className="opt opt-flat"
                style={{ gridTemplateColumns: "44px minmax(0, 1fr) 24px", minHeight: 60 }}
                onClick={() => {
                  onAdd({ actionType: a.type, quantity: 0, unit: a.unit });
                  close();
                }}
              >
                <span className="icbox">
                  <Icon name={actionIcon(a.type)} />
                </span>
                <span>
                  <b>{a.label}</b>
                  <span className="label">{a.parked ? `${a.unit}; kept aside in this version, adds 0 to the score` : a.unit}</span>
                </span>
                <Icon name="plus" />
              </button>
            ))}
            {list.length === 0 && <p className="tk-label py-3">No action with these words in our list.</p>}
          </div>
          <button type="button" className="textlink self-center" onClick={() => setWords(other)}>
            <Icon name="text" />
            Not in the list? Describe it in your words
          </button>
        </div>
      ) : (
        <div className="tk-side" style={{ gap: 12 }}>
          <Field
            id="other-actions"
            label="Describe the action in your words"
            hintIcon="eye"
            hint={`A validator reads it with your proof. It adds nothing to the score until the action is in our list. ${words.length} of ${MAX_OTHER_ACTIONS} characters.`}
          >
            <textarea id="other-actions" rows={4} value={words} onChange={(e) => setWords(e.target.value.slice(0, MAX_OTHER_ACTIONS))} placeholder="For example: we repaired 2 fishing boats for the village." className="field" />
          </Field>
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => {
              onOther(words.trim());
              close();
            }}
          >
            Save
          </button>
          <button type="button" className="btn btn-secondary btn-block" onClick={() => setWords(null)}>
            <Icon name="back" />
            Back to the list
          </button>
        </div>
      )}
    </Sheet>
  );
}

export function StepActions({
  f,
  set,
  err,
  reader,
  flags,
  detected,
  onUpdate,
  onRemove,
  onAdd,
  onBackToText,
}: StepProps & {
  reader: "pending" | "ai" | "keywords";
  flags: ScoreFlag[];
  detected: ImpactDomain | null;
  onUpdate: (i: number, patch: Partial<ExtractedActionV02>) => void;
  onRemove: (i: number) => void;
  onAdd: (a: ExtractedActionV02) => void;
  onBackToText: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const area = (f.domain || detected || "") as ImpactDomain | "";
  const sheet = <AddAction open={adding} onClose={() => setAdding(false)} startArea={area} onAdd={onAdd} other={f.otherActions} onOther={(t) => set({ otherActions: t })} />;
  const inWords = f.otherActions.trim() && (
    <div className="card tk-act">
      <div className="tk-act-head">
        <span className="icbox">
          <Icon name="text" />
        </span>
        <b>In your words</b>
        <button type="button" className="tk-x" onClick={() => set({ otherActions: "" })} aria-label="Remove the action described in your words">
          <Icon name="x" />
        </button>
      </div>
      <p className="text-meta" style={{ overflowWrap: "anywhere" }}>{f.otherActions}</p>
      <Hint icon="eye">A validator reads it with your proof. It adds nothing to the score until the action is in our list.</Hint>
    </div>
  );
  if (reader === "pending") {
    return (
      <>
        <p className="tk-wait" role="status">
          <Icon name="spin" />
          Reading your text and listing the actions. A few seconds.
        </p>
        {[0, 1].map((k) => (
          <div key={k} className="card tk-act" aria-hidden="true">
            <div className="tk-act-head">
              <span className="skel h-11 w-11" />
              <span className="skel h-5 w-2/3" />
            </div>
            <div className="tk-two">
              <span className="skel h-12" />
              <span className="skel h-12" />
            </div>
          </div>
        ))}
      </>
    );
  }
  if (f.actions.length === 0) {
    return (
      <div className="tk-state">
        <span className="medal medal-off">
          <Icon name="search" />
        </span>
        <h2>We found no actions in your text</h2>
        <p>It has no numbers we can count yet. Say how many trees, kilograms, people or animals.</p>
        <button type="button" className="btn btn-primary" onClick={onBackToText}>
          <Icon name="text" />
          Back to my text
        </button>
        <button type="button" className="textlink" onClick={() => setAdding(true)}>
          <Icon name="plus" />
          Add an action by hand
        </button>
        {inWords}
        {sheet}
      </div>
    );
  }
  const shown = flags.filter((x) => ACTION_FLAGS.includes(x.code));
  const needLook = new Set(shown.map((x) => x.actionType).filter(Boolean)).size;
  return (
    <>
      <Hint icon="spark">
        We found {f.actions.length} {f.actions.length === 1 ? "action" : "actions"} in your text.{" "}
        {needLook > 0 ? `${needLook === 1 ? "One needs" : `${needLook} need`} a look.` : "Correct a number if it is wrong."}
      </Hint>
      {reader === "keywords" && (
        <Note title="Read by a simple keyword reader">The AI did not answer this time. Check every line carefully.</Note>
      )}
      {f.actions.map((a, i) => {
        const w = ACTION_WEIGHTS_V02[a.actionType];
        const own = shown.filter((x) => x.actionType === a.actionType);
        const qErr = err(`action-${i}`);
        return (
          <div key={`${a.actionType}-${i}`} className="card tk-act">
            <div className="tk-act-head">
              <span className="icbox">
                <Icon name={actionIcon(a.actionType)} />
              </span>
              <b>{actionLabel(a.actionType)}</b>
              <button type="button" className="tk-x" onClick={() => onRemove(i)} aria-label={`Remove ${actionLabel(a.actionType)}`}>
                <Icon name="x" />
              </button>
            </div>
            <div className="tk-two">
              <Field id={`q-${i}`} label="How many" error={qErr}>
                <DecimalInput id={`q-${i}`} value={a.quantity} onChange={(v) => onUpdate(i, { quantity: v ?? 0 })} error={qErr} />
              </Field>
              <Field id={`u-${i}`} label="Unit">
                <input id={`u-${i}`} value={a.unit} onChange={(e) => onUpdate(i, { unit: e.target.value.slice(0, 30) })} className="field" />
              </Field>
            </div>
            {(AREA_ACTIONS.includes(a.actionType) || SURVIVAL_ACTIONS.includes(a.actionType)) && (
              <div className="tk-two">
                {AREA_ACTIONS.includes(a.actionType) && (
                  <Field id={`a-${i}`} label="Planted area, ha">
                    <DecimalInput id={`a-${i}`} value={a.areaHa} onChange={(v) => onUpdate(i, { areaHa: v })} placeholder="e.g. 1.2" />
                  </Field>
                )}
                <Field id={`s-${i}`} label="Survived, %">
                  <input
                    id={`s-${i}`}
                    inputMode="decimal"
                    value={a.survivalRate !== undefined ? String(Math.round(a.survivalRate * 100)) : ""}
                    onChange={(e) => {
                      const p = num(e.target.value);
                      onUpdate(i, { survivalRate: p !== undefined ? Math.min(Math.max(p, 0), 100) / 100 : undefined });
                    }}
                    placeholder="optional, e.g. 80"
                    className="field"
                  />
                </Field>
              </div>
            )}
            {AREA_ACTIONS.includes(a.actionType) && <Hint icon="ruler">Counted by planted area and years.</Hint>}
            {!AREA_ACTIONS.includes(a.actionType) && w && <Hint icon="ruler">Counted in {w.inputUnit}.</Hint>}
            {a.actionType === "mangroves_planted" && (
              <div className="tk-pick tk-pick-2" role="group" aria-label="Mangrove form">
                {(
                  [
                    ["tree", "tree", "Tall mangrove trees"],
                    ["shrub", "sprout", "Low shrub mangrove"],
                  ] as const
                ).map(([v, icon, label]) => (
                  <button key={v} type="button" aria-pressed={(a.mangroveForm ?? "tree") === v} onClick={() => onUpdate(i, { mangroveForm: v })}>
                    <Icon name={icon} />
                    {label}
                  </button>
                ))}
              </div>
            )}
            {own.map((x, k) => {
              const t = flagText(x, a);
              return (
                <Note key={k} title={t.title}>
                  {t.body}
                  {x.code === "out_of_scope" && (
                    <a href="/methodology" className="textlink">
                      <Icon name="ruler" />
                      Why some actions are kept aside
                    </a>
                  )}
                </Note>
              );
            })}
          </div>
        );
      })}
      {inWords}
      <button type="button" className="textlink self-start" onClick={() => setAdding(true)}>
        <Icon name="plus" />
        Add an action
      </button>
      {sheet}
      <div className="tk-fld">
        <span className="field-label" id="area-label">
          Main area{f.domain ? "" : ", detected from the actions"}
        </span>
        <div className="chips flex-wrap" role="group" aria-labelledby="area-label">
          {DOMAIN_KEYS.map((d) => (
            <button key={d} type="button" className="chip" aria-pressed={area === d} onClick={() => set({ domain: d === detected ? "" : d })}>
              <Icon name={DOMAIN_ICON[d]} />
              {DOMAIN_LABEL[d]}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

// ---------- 3. Where and when ----------

const ECOSYSTEMS: [Ecosystem, IconName, string][] = [
  ["mangrove", "sprout", "Mangrove"],
  ["forest", "tree", "Forest"],
  ["coral_reef", "reef", "Coral reef"],
  ["seagrass", "seagrass", "Seagrass"],
  ["grassland", "grass", "Grassland"],
  ["coast", "coast", "Coast"],
  ["urban", "city", "Urban"],
  ["other", "plus", "Other"],
];
const COUNTRIES = [...new Set([...Object.keys(GRID_FACTORS), ...Object.keys(MIN_WAGE_REFERENCE)])]
  .map((c) => [c, countryName(c)] as const)
  .sort((a, b) => a[1].localeCompare(b[1]));

export function StepWhere({ f, set, err }: StepProps) {
  const [typing, setTyping] = useState(false);
  const la = num(f.lat);
  const lo = num(f.lon);
  const center = la !== undefined && lo !== undefined && Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? { lat: la, lon: lo } : null;
  const pinErr = err("pin");
  return (
    <>
      <div className="tk-fld">
        <span className="field-label" id="pin-label">
          Where the work was done
        </span>
        <PlaceMap
          center={center}
          mode="pin"
          onPick={(p) => set({ lat: p.lat.toFixed(5), lon: p.lon.toFixed(5) })}
          caption={center ? "Tap the map or drag the pin to move it" : "Tap the map to place the pin"}
          label="Map. Tap to place the pin where the work was done; the coordinates can also be typed below."
          className={`h-[240px] lg:h-[340px] ${pinErr ? "tk-map-bad" : ""}`}
          fallback={
            <p className="note" role="status">
              <Icon name="alert" />
              <span>The map did not load. Type the coordinates of the place below.</span>
            </p>
          }
        />
        <div className="tk-maprow">
          <button type="button" className="textlink" aria-expanded={typing} onClick={() => setTyping(!typing)}>
            <Icon name="edit" />
            {typing ? "Hide the coordinates" : "Type the coordinates"}
          </button>
          {center && (
            <span className="tk-label" aria-live="polite">
              {center.lat.toFixed(4)}, {center.lon.toFixed(4)}
            </span>
          )}
        </div>
        {pinErr && (
          <p className="errtxt" role="alert">
            <Icon name="alert" />
            <span>{pinErr}</span>
          </p>
        )}
        {(typing || err("lat") || err("lon")) && (
          <div className="tk-two" style={{ marginTop: 8 }}>
            <Field id="lat" label="Latitude" icon="pin" error={err("lat")}>
              <input id="lat" inputMode="decimal" value={f.lat} onChange={(e) => set({ lat: e.target.value })} placeholder="e.g. 9.7870" className="field" {...invalid("lat", err("lat"))} />
            </Field>
            <Field id="lon" label="Longitude" icon="pin" error={err("lon")}>
              <input id="lon" inputMode="decimal" value={f.lon} onChange={(e) => set({ lon: e.target.value })} placeholder="e.g. 100.0580" className="field" {...invalid("lon", err("lon"))} />
            </Field>
          </div>
        )}
        <Hint icon="lock">The validator sees the exact point. The public page shows the place within about 1 km.</Hint>
      </div>
      <Field id="country" label="Country" icon="globe">
        <select id="country" value={f.country} onChange={(e) => set({ country: e.target.value })} className="field">
          <option value="">Other or not listed</option>
          {COUNTRIES.map(([c, name]) => (
            <option key={c} value={c}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <div className="tk-fld">
        <span className="field-label" id="eco-label">
          Ecosystem
        </span>
        <div className="tk-pick" role="group" aria-labelledby="eco-label">
          {ECOSYSTEMS.map(([v, icon, label]) => (
            <button key={v} type="button" aria-pressed={f.ecosystem === v} onClick={() => set({ ecosystem: f.ecosystem === v ? "" : v })}>
              <Icon name={icon} />
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="tk-two">
        <Field id="from" label="From">
          <input id="from" type="date" value={f.periodStart} onChange={(e) => set({ periodStart: e.target.value })} className="field" />
        </Field>
        <Field id="to" label="To" error={err("periodEnd")}>
          <input id="to" type="date" value={f.periodEnd} onChange={(e) => set({ periodEnd: e.target.value })} className="field" {...invalid("to", err("periodEnd"))} />
        </Field>
      </div>
      <button type="button" className="tk-choice" aria-pressed={f.adjacent} onClick={() => set({ adjacent: !f.adjacent })}>
        <span>
          <Icon name="check" />
        </span>
        The site joins existing mangrove, forest or reef
      </button>
    </>
  );
}

// ---------- 4. Proof ----------

const REGISTRIES = [
  ["none", "Not registered"],
  ["verra", "Verra"],
  ["gold_standard", "Gold Standard"],
  ["plan_vivo", "Plan Vivo"],
  ["hypercerts", "Hypercerts"],
  ["other", "Other"],
] as const;

const RUNGS: [string, string][] = [
  ["Public trace", "Basic verification"],
  ["Dated and placed", ""],
  ["Confirmed by a second party", "Independent confirmation"],
  ["Measured by a third party", ""],
];

export function linkParts(url: string): { host: string; rest: string } {
  try {
    const u = new URL(url);
    const rest = `${u.pathname}${u.search}`.replace(/\/$/, "");
    return { host: u.hostname.replace(/^www\./, ""), rest: rest.length > 48 ? `${rest.slice(0, 47)}…` : rest };
  } catch {
    return { host: url, rest: "" };
  }
}

export function EvidenceLadder({ level }: { level: number }) {
  return (
    <div className="tk-lad">
      {RUNGS.map(([name, group], k) => {
        const n = k + 1;
        const state = n < level ? "done" : n === level ? "exp" : "";
        return (
          <Fragment key={name}>
            {group && (
              <span className="tk-label" style={{ marginTop: k ? 10 : 0 }}>
                {group}
              </span>
            )}
            <div className={`tk-rung ${state} ${group ? "first" : ""}`}>
              <span>{n}</span>
              <b>{name}</b>
              <span className="tk-label">{n < level ? "you have it" : n === level ? "expected" : "not yet"}</span>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthYear = (iso: string) => `${MONTH[Number(iso.slice(5, 7)) - 1] ?? ""} ${iso.slice(0, 4)}`;

function LinkMarks({ url, st, hasPeriod, onCheck }: { url: string; st?: LinkState; hasPeriod: boolean; onCheck: () => void }) {
  const gallery = isGalleryLink(url) && <span className="mark">also in the gallery</span>;
  if (!st || st.state === "checking") {
    return (
      <span className="tk-marks" role="status">
        <span className="mark">
          <Icon name="spin" />
          checking
        </span>
        {gallery}
      </span>
    );
  }
  if (st.state === "closed") {
    return (
      <>
        <span className="tk-marks">
          <span className="mark mark-bad">
            <Icon name="lock" />
            we cannot open it
          </span>
          {gallery}
        </span>
        <span className="tk-label">If the page needs a login, open it to anyone with the link or add a link to a screenshot. A validator will also try by hand.</span>
        <button type="button" className="textlink" onClick={onCheck}>
          Check again
        </button>
      </>
    );
  }
  if (st.state === "outside") {
    return (
      <>
        <span className="tk-marks">
          <span className="mark mark-warn">
            <Icon name="alert" />
            dated {monthYear(st.date)}, too {st.side}
          </span>
          {gallery}
        </span>
        <span className="tk-label">Change the period in step 3 or remove the link.</span>
      </>
    );
  }
  if (st.state === "unknown") {
    return (
      <>
        <span className="tk-marks">
          <span className="mark">not checked yet</span>
          {gallery}
        </span>
        <button type="button" className="textlink" onClick={onCheck}>
          Check again
        </button>
      </>
    );
  }
  return (
    <span className="tk-marks">
      <span className="mark">
        <Icon name="check" />
        {st.state === "ok" && hasPeriod ? "opens, dates fit" : st.state === "no_date" && hasPeriod ? "opens, no date on the page" : "opens"}
      </span>
      {gallery}
    </span>
  );
}

export function StepProof({
  f,
  set,
  err,
  level,
  linkStates,
  onCheck,
  holding,
  changePhotos,
  keptPhotos,
}: StepProps & {
  level: number;
  linkStates: (url: string) => LinkState | undefined;
  onCheck: (url: string) => void;
  holding: string;
  changePhotos: (fn: (cur: PhotoRef[]) => PhotoRef[]) => void;
  /** Sending an impact again: the photos already sent stay with it and are not changed here. */
  keptPhotos?: number;
}) {
  const [draft, setDraft] = useState("");
  const [addErr, setAddErr] = useState<string | undefined>();
  const add = () => {
    const r = normalizeLink(draft, f.links);
    if (!r.ok) return setAddErr(r.error);
    set({ links: [...f.links, r.url] });
    setDraft("");
    setAddErr(undefined);
  };
  const linkErr = addErr ?? (f.links.length === 0 ? err("links") : undefined);
  return (
    <>
      <h3 className="field-label" style={{ marginBottom: -8 }}>
        Links and photos that show the work
      </h3>
      {keptPhotos === undefined ? (
        <Photos holding={holding} photos={f.photos} consent={f.consent} consentError={err("consent")} change={changePhotos} onConsent={(v) => set({ consent: v })} />
      ) : (
        <p className="hint">
          <Icon name="camera" />
          <span>{keptPhotos > 0 ? `Your ${keptPhotos === 1 ? "photo stays" : `${keptPhotos} photos stay`} with this impact.` : "No photos were sent with this impact."}</span>
        </p>
      )}
      <div className="tk-fld">
        <span className="field-label">Links</span>
        {f.links.length > 0 && (
          <ul className="card tk-links">
            {f.links.map((url) => {
              const p = linkParts(url);
              return (
                <li key={url} className="tk-linkrow">
                  <span className="icbox">
                    <Icon name="link" />
                  </span>
                  <span>
                    <b>{p.host}</b>
                    {p.rest && <span className="tk-label">{p.rest}</span>}
                    <LinkMarks url={url} st={linkStates(url)} hasPeriod={!!(f.periodStart || f.periodEnd)} onCheck={() => onCheck(url)} />
                  </span>
                  <button type="button" className="tk-x" onClick={() => set({ links: f.links.filter((l) => l !== url) })} aria-label={`Remove the link to ${p.host}`}>
                    <Icon name="x" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="tk-fld">
        <label htmlFor="newlink" className="field-label">
          Add a link to a post, video or report
        </label>
        <div className="tk-addrow">
          <div className="tk-inp">
            <Icon name="link" />
            <input
              id="newlink"
              type="url"
              inputMode="url"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setAddErr(undefined);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              }}
              placeholder="https://"
              disabled={f.links.length >= MAX_LINKS}
              className="field"
              {...invalid("newlink", linkErr)}
            />
          </div>
          <button type="button" className="btn btn-secondary" onClick={add} disabled={f.links.length >= MAX_LINKS}>
            Add
          </button>
        </div>
        {linkErr ? (
          <p className="errtxt" id="newlink-err" role="alert">
            <Icon name="alert" />
            <span>{linkErr}</span>
          </p>
        ) : (
          <Hint>
            {f.links.length} of {MAX_LINKS} links. We save a dated copy and compare dates, numbers and place with your text.
          </Hint>
        )}
      </div>
      <section className="tk-fld" aria-labelledby="lad-h">
        <h3 id="lad-h" className="field-label">
          Evidence level, set by a validator
        </h3>
        <EvidenceLadder level={level} />
        <Hint icon="shield">
          Expected level: {level} of 4. One working public link is the minimum to be listed; a letter from a partner, school or local authority can lift it to level 3.
        </Hint>
      </section>
      <div className="tk-fld">
        <span className="field-label" id="reg-label">
          Registered anywhere else?
        </span>
        <div className="chips flex-wrap" role="group" aria-labelledby="reg-label">
          {REGISTRIES.map(([v, l]) => (
            <button key={v} type="button" className="chip" aria-pressed={f.registry === v} onClick={() => set({ registry: f.registry === v ? "" : v })}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {CARBON_STANDARDS.includes(f.registry) && (
        <Field
          id="serial"
          label="Registry serial number"
          icon="doc"
          error={err("serial")}
          hintIcon="alert"
          hint="With a serial number, the trees and restored hectares of this impact stay as evidence and add nothing to Impact Value: their carbon is already counted in that registry."
        >
          <input id="serial" value={f.serial} onChange={(e) => set({ serial: e.target.value.slice(0, 100) })} autoComplete="off" spellCheck={false} className="field" {...invalid("serial", err("serial"))} />
        </Field>
      )}
    </>
  );
}

// ---------- 5. What it took ----------

const COST_FIELDS: [CostCategory, IconName, string][] = [
  ["materials", "sprout", "Materials"],
  ["transport", "truck", "Transport"],
  ["equipment", "tool", "Equipment"],
  ["food", "cup", "Food and water"],
  ["services", "users", "Paid services"],
  ["other", "plus", "Other"],
];

export function StepCost({ f, set, err, costUsd, uplift }: StepProps & { costUsd: CostInUsd | null; uplift: number }) {
  const wage = f.country ? MIN_WAGE_REFERENCE[f.country] : undefined;
  const all = Object.keys(FX_USD);
  const first = [...new Set([wage?.currency, "USD", "THB", "VND"].filter((c): c is string => !!c && all.includes(c)))].slice(0, 3);
  const [more, setMore] = useState(false);
  const shown = more || (f.currency && !first.includes(f.currency)) ? all : first;
  const cur = f.currency ? `, ${f.currency}` : "";
  if (COST_FIELDS.length !== COST_CATEGORIES.length) throw new Error("cost fields out of step with the engine");
  return (
    <>
      <Hint icon="wallet">
        The price comes from your impact. What the work took can raise it by up to half; it does not change the impact score. Count everyone&apos;s time and the money
        you spent.
      </Hint>
      <div className="tk-fld">
        <span className="field-label" id="cur-label">
          Currency
        </span>
        <div className="chips flex-wrap" role="group" aria-labelledby="cur-label">
          {shown.map((c) => (
            <button key={c} type="button" className="chip" aria-pressed={f.currency === c} onClick={() => set({ currency: f.currency === c ? "" : c })}>
              {c}
            </button>
          ))}
          {shown.length < all.length && (
            <button type="button" className="chip" onClick={() => setMore(true)}>
              <Icon name="plus" />
              Other
            </button>
          )}
        </div>
        {err("currency") && (
          <p className="errtxt" role="alert">
            <Icon name="alert" />
            <span>{err("currency")}</span>
          </p>
        )}
      </div>
      <div>
        <div className="tk-two">
          <Field id="hours" label="Volunteer hours" icon="clock" error={err("hours")}>
            <input id="hours" inputMode="decimal" value={f.hours} onChange={(e) => set({ hours: e.target.value })} placeholder="people × hours" className="field" {...invalid("hours", err("hours"))} />
          </Field>
          <Field id="hourly" label={`Value of one hour${cur}`} error={err("hourly")}>
            <input id="hourly" inputMode="decimal" value={f.hourly} onChange={(e) => set({ hourly: e.target.value })} className="field" {...invalid("hourly", err("hourly"))} />
          </Field>
        </div>
        {wage && (
          <Hint>
            Minimum wage in {countryName(f.country)}: {fmt(wage.hourly, 2)} {wage.currency} per hour
          </Hint>
        )}
      </div>
      <fieldset className="tk-fld">
        <legend className="field-label">Money spent{cur}</legend>
        <div className="tk-two">
          {COST_FIELDS.map(([k, icon, label]) => (
            <Field key={k} id={`spent-${k}`} label={<span className="font-normal">{label}</span>} icon={icon} error={err(`spent-${k}`)}>
              <input
                id={`spent-${k}`}
                inputMode="decimal"
                value={f.spent[k] ?? ""}
                onChange={(e) => set({ spent: { ...f.spent, [k]: e.target.value } })}
                placeholder="0"
                className="field"
                {...invalid(`spent-${k}`, err(`spent-${k}`))}
              />
            </Field>
          ))}
        </div>
      </fieldset>
      <div className="card tk-box">
        <div className="tk-money">
          <div>
            <span className="tk-label">This work raises the price by</span>
            <div className="num mt-1.5 text-[1.625rem]">+{fmt(uplift * 100, 1)}%</div>
          </div>
          <span className="text-meta text-muted">limit +50%</span>
        </div>
        <div className="bar" role="img" aria-label={`${fmt(uplift * 100, 1)}% of the 50% limit`}>
          <i style={{ width: `${Math.min(100, (uplift / 0.5) * 100)}%` }} />
        </div>
        {costUsd ? (
          <div className="tk-kv">
            <Icon name="clock" />
            <span>
              In total: time ${fmt(costUsd.labourUsd, 0)}, money ${fmt(costUsd.spentUsd, 0)}
            </span>
            <span className="v">≈ ${fmt(costUsd.totalUsd, 0)}</span>
          </div>
        ) : (
          <span className="tk-label">Choose a currency and add hours or money to see the total.</span>
        )}
      </div>
    </>
  );
}
