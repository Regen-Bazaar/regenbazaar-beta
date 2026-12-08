"use client";

import { PartnerLogo } from "../partners/PartnerBits";
import { SplitBar } from "../impact/parts";
import { actionLabel, type CostInUsd, type ExtractedActionV02, type IVResultV02, type ImpactDomain, type PriceResultV02 } from "@rb/impact-engine";
import { Icon } from "../ui/Icon";
import { Emblem } from "../ui/Emblem";
import { sdgNumbers } from "../../lib/sdg";
import { FrameworkTag } from "../FrameworkTag";
import { ErrorNote } from "../ErrorNote";
import { DOMAIN_LABEL, fmt } from "../../lib/impact-view";
import { STEPS, fixList, type Problem, type TokenizeForm } from "../../lib/tokenize/form";
import { DOMAIN_ICON, Kv, actionIcon, actionNoun, countryName, periodText } from "./parts";

export interface Derived {
  scored: ExtractedActionV02[];
  iv: IVResultV02;
  costUsd: CostInUsd | null;
  price: PriceResultV02 | null;
  level: number;
  photos: number; // photos in the form plus those already attached to an impact sent again
}

const short = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

function proofText(f: TokenizeForm, level: number, photos: number): string {
  const parts = [
    photos ? `${photos} ${photos === 1 ? "photo" : "photos"}` : "",
    f.links.length ? `${f.links.length} ${f.links.length === 1 ? "link" : "links"}` : "",
  ].filter(Boolean);
  if (parts.length === 0) return "no links yet";
  return `${parts.join(", ")}, level ${level} expected`;
}

/** "Your impact so far": the card a buyer will roughly see, built from what is typed so far. `full` adds place, proof and price. */
export function Summary({ f, d, full, seed }: { f: TokenizeForm; d: Derived; full: boolean; seed: string }) {
  const area = (f.domain || d.iv.primaryDomain || "") as ImpactDomain | "";
  const has = d.scored.length > 0;
  const tiles = [...d.scored].sort((a, b) => b.quantity - a.quantity).slice(0, 3);
  const place = countryName(f.country);
  const period = periodText(f.periodStart, f.periodEnd);
  return (
    <div className="card tk-prev">
      <div className="tk-prev-top">
        {has ? (
          // The pattern is drawn from this draft's own number; after sending it is drawn from the impact's number.
          <Emblem seed={seed} domain={area || null} sdgs={sdgNumbers(d.iv.frameworkTags.sdg)} className="tk-emblem" />
        ) : (
          <span className="tk-area off">
            <Icon name={area ? DOMAIN_ICON[area] : "sprout"} />
          </span>
        )}
        <div>
          <h3>{f.title.trim() || "Your impact"}</h3>
          {!has ? (
            <span className="tk-label">no actions yet, so no Impact Value and no price estimate</span>
          ) : full && place ? (
            <span className="tk-place">
              <Icon name="pin" />
              {place}
            </span>
          ) : (
            <span className="tk-label">{full ? "no country chosen" : "place and proof come in the next steps"}</span>
          )}
        </div>
      </div>
      {has && (
        <>
          <div className="tk-tiles">
            {tiles.map((a, i) => (
              <div key={`${a.actionType}-${i}`} className="tk-tile">
                <Icon name={actionIcon(a.actionType)} />
                <span className="num">{fmt(a.quantity)}</span>
                <span className="tk-label">{actionNoun(a.actionType, a.unit)}</span>
              </div>
            ))}
          </div>
          {(d.iv.frameworkTags.sdg.length > 0 || d.iv.frameworkTags.ebf.length > 0) && (
            <div className="tk-tags">
              {d.iv.frameworkTags.sdg.map((s) => (
                <FrameworkTag key={s} kind="sdg" value={s} link={false} />
              ))}
              {d.iv.frameworkTags.ebf.map((e) => (
                <FrameworkTag key={e} kind="ebf" value={e} link={false} />
              ))}
            </div>
          )}
          <div>
            {full && period && <Kv icon="calendar" label="Period" value={period} />}
            {full && <Kv icon="camera" label="Proof" value={proofText(f, d.level, d.photos)} />}
            {full && d.costUsd && <Kv icon="clock" label="What it took" value={`≈ $${fmt(d.costUsd.totalUsd, 0)}`} />}
            <Kv icon="seal" label="Impact Value, our index" value={fmt(d.iv.impactValue)} />
            {full && (
              <Kv
                icon="wallet"
                label="Price estimate, all 100 editions"
                sub="final after a validator sets the level"
                value={d.price ? `≈ $${fmt(d.price.totalUsd, 2)}` : "after the first link"}
              />
            )}
          </div>
        </>
      )}
      <a href="/methodology" className="textlink self-start">
        <Icon name="ruler" />
        How impact is scored
      </a>
    </div>
  );
}

const REGISTRY_NAME: Record<string, string> = { verra: "Verra", gold_standard: "Gold Standard", plan_vivo: "Plan Vivo" };

/** Each action with the points it adds, and why a line adds nothing. */
export function HowCounted({ f, d }: { f: TokenizeForm; d: Derived }) {
  if (d.iv.breakdown.length === 0) return null;
  const zeroReason = (actionType: string): string | undefined => {
    const fl = d.iv.flags.find((x) => x.actionType === actionType && ["registry_required", "out_of_scope", "unit_mismatch", "needs_area"].includes(x.code));
    if (!fl) return undefined;
    if (fl.code === "registry_required") {
      return `kept as evidence: its carbon is counted in the ${REGISTRY_NAME[f.registry] ?? "other"} registry, serial ${f.serial.trim()}`;
    }
    if (fl.code === "out_of_scope") return "kept aside in this version";
    if (fl.code === "unit_mismatch") return "the unit cannot be counted";
    return "no planted area, so its carbon is not counted";
  };
  return (
    <section className="tk-fld" aria-labelledby="counted-h">
      <h3 id="counted-h" className="field-label">
        How your actions are counted
      </h3>
      <div className="card tk-links">
        {d.iv.breakdown.map((b) => (
          <Kv
            key={b.actionType}
            icon={actionIcon(b.actionType)}
            label={`${actionLabel(b.actionType)}, ${fmt(b.quantity, 2)} ${b.inputUnit}`}
            sub={(b.raw === 0 && zeroReason(b.actionType)) || `${fmt(b.units, 2)} ${b.scoredUnit} × ${fmt(b.aw, 3)}${b.sm !== 1 ? ` × ${fmt(b.sm, 2)}` : ""}${b.esm !== 1 ? ` × ${fmt(b.esm, 2)}` : ""}${b.s !== 1 ? ` × ${fmt(b.s, 2)}` : ""}`}
            value={fmt(b.raw, 2)}
          />
        ))}
        {d.iv.domainScores.length > 1 &&
          d.iv.domainScores.map((s) => <Kv key={s.domain} icon={DOMAIN_ICON[s.domain]} label={`${DOMAIN_LABEL[s.domain]} in total`} value={fmt(s.score, 2)} />)}
      </div>
    </section>
  );
}

const STEP_ICONS = ["text", "list", "pin", "camera", "wallet"] as const;

export function ReviewStep({
  f,
  d,
  problems,
  closedLinks,
  goTo,
  networkName,
  seed,
  sending,
  sendError,
  draftSaved,
  networkFixed = false,
  partner = null,
}: {
  f: TokenizeForm;
  d: Derived;
  problems: Problem[];
  closedLinks: number;
  goTo: (step: number) => void;
  networkName: string;
  seed: string;
  sending: boolean;
  sendError: string | null;
  draftSaved: boolean;
  /** Sending an impact again: it stays on the network it was first sent to. */
  networkFixed?: boolean;
  /** The partner the creator names, shown with the split before signing. */
  partner?: { name: string; logoPath: string | null; feeBps: number } | null;
}) {
  const fixes = fixList(problems);
  return (
    <>
      {sendError && (
        <div className="note note-bad" role="alert">
          <Icon name="alert" />
          <div>
            <b>{draftSaved ? "Not sent. Your draft is safe" : "Not sent. Nothing is lost"}</b>
            {draftSaved ? "Everything you entered is saved on this device. Try again in a moment." : "Everything you entered is still on this page. Try again in a moment."}
            <ErrorNote text={sendError} className="mt-1 text-label" />
          </div>
        </div>
      )}
      {fixes.length > 0 && (
        <div className="note note-bad" style={{ gridTemplateColumns: "minmax(0, 1fr)" }} role="alert">
          <div>
            <b>
              {fixes.length} {fixes.length === 1 ? "thing" : "things"} to fix before sending
            </b>
            <div className="mt-1.5">
              {fixes.map((x) => (
                <button key={`${x.step}-${x.fix}`} type="button" className="tk-fixrow" onClick={() => goTo(x.step)}>
                  <Icon name="alert" />
                  <span>
                    {x.fix}, step {x.step + 1}
                  </span>
                  <Icon name="chev" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {closedLinks > 0 && closedLinks === f.links.length && (
        <div className="note" role="status">
          <Icon name="lock" />
          <div>
            <b>{closedLinks === 1 ? "Your only link does not open for us" : "None of your links opens for us"}</b>
            You can still send: a validator will try by hand. A link that opens, or a screenshot, makes the check faster.
            <button type="button" className="textlink" onClick={() => goTo(3)}>
              Go to the links, step 4
            </button>
          </div>
        </div>
      )}
      <Summary f={f} d={d} full seed={seed} />
      <HowCounted f={f} d={d} />
      {f.otherActions.trim() && (
        <div className="card tk-links">
          <Kv icon="text" label="In your words, for the validator" sub={f.otherActions.trim()} value="0" />
        </div>
      )}
      <div className="card tk-links">
        <Kv
          icon="users"
          label="Who gets paid"
          value={f.orgName.trim() || f.payoutWallet ? `${f.orgName.trim() || "no name"}, ${f.payoutWallet ? short(f.payoutWallet) : "no wallet"}` : "not given"}
        />
        {partner && (
          <>
            <div className="tk-kv">
              <PartnerLogo partner={partner} size="s" />
              <span>Came through</span>
              <span className="v">{partner.name}</span>
            </div>
            <div className="psplit tk-psplit">
              <span>Each sale pays</span>
              <SplitBar creator="You" partner={{ name: "Partner", feeBps: partner.feeBps }} />
              <p className="hint !mt-0">
                <Icon name="sign" />
                <span>The partner is part of what you sign.</span>
              </p>
            </div>
          </>
        )}
      </div>
      <div className="tk-fld">
        <span className="tk-label mb-2" id="change-label">
          Change a step
        </span>
        <div className="chips flex-wrap" role="group" aria-labelledby="change-label">
          {STEP_ICONS.map((icon, i) => (
            <button key={icon} type="button" className="chip" onClick={() => goTo(i)} disabled={sending}>
              <Icon name={icon} />
              {STEPS[i]}
              <Icon name="edit" />
            </button>
          ))}
        </div>
      </div>
      <p className="hint">
        <Icon name="globe" />
        <span>
          {networkFixed
            ? `Listed on ${networkName} only, the network it was first sent to. One impact is never listed on two networks.`
            : `Listed on ${networkName} only. One impact is never listed on two networks. To choose another network, use the network button at the top before sending.`}
        </span>
      </p>
      <p className="hint">
        <Icon name="sign" />
        <span>
          To send, you sign the impact with your payout wallet: a short message, no fee, nothing goes on-chain. Check that it names{" "}
          <b>{typeof window === "undefined" ? "this site" : window.location.host}</b>. The signature proves the impact comes from the wallet that gets paid.
        </span>
      </p>
      {sending && (
        <p className="tk-wait" role="status">
          <Icon name="spin" />
          Confirm in your wallet, then we send to the validators. Keep this page open for a few seconds.
        </p>
      )}
    </>
  );
}

export function WhatNext() {
  return (
    <div className="card tk-box">
      <span className="tk-label">What happens next</span>
      <div className="tk-tline">
        <span>Automatic checks of dates, numbers and place</span>
        <span>A validator checks the proof and sets its level</span>
        <span>Listed for sale: 100 editions</span>
        <span>Each sale pays your wallet at once</span>
      </div>
    </div>
  );
}

const STAGES = ["Sent", "Checked", "Verified", "On sale", "Sold out"];

export function Sent({ id, title, area, sdgs, onAnother }: { id: string; title: string; area: ImpactDomain | ""; sdgs: number[]; onAnother: () => void }) {
  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return (
    <main className="page-wrap py-8 md:py-12">
      <h1 className="text-[clamp(1.625rem,4vw,3rem)]" tabIndex={-1} id="sent-h">
        Sent for verification
      </h1>
      <div className="tk-cols">
        <div className="tk-side">
          <div className="card tk-prev" role="status">
            <div className="tk-prev-top">
              <Emblem seed={id} domain={area || null} sdgs={sdgs} className="tk-emblem" />
              <div>
                <h3>{title}</h3>
                <span className="tk-place">
                  <Icon name="calendar" />
                  sent {today}
                </span>
              </div>
            </div>
            <div className="tk-track" role="img" aria-label="Stage 1 of 5: sent">
              {STAGES.map((s, i) => (
                <div key={s} className={i === 0 ? "now" : ""}>
                  <i />
                  {s}
                </div>
              ))}
            </div>
            <p className="text-meta text-muted">A validator checks your proof next. The impact is not listed for sale until then. You will see the result on My impacts.</p>
          </div>
          <div className="tk-rowbtns">
            <a href="/my-impacts" className="btn btn-primary">
              <Icon name="grid" />
              See my impacts
            </a>
            <a href={`/submission/${id}`} className="btn btn-secondary">
              <Icon name="eye" />
              Preview the page, only you see it
            </a>
            <button type="button" className="btn btn-secondary" onClick={onAnother}>
              <Icon name="plus" />
              Tokenize another impact
            </button>
          </div>
        </div>
        <aside className="tk-side tk-aside">
          <div className="card tk-box">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-[1.5px] border-gold bg-accent-tint">
                <Icon name={area ? DOMAIN_ICON[area] : "sprout"} className="h-5 w-5" />
              </span>
              <div>
                <b className="block leading-tight">Once verified: points in {area ? DOMAIN_LABEL[area] : "your area"}</b>
                <span className="text-meta text-muted">and your First impact badge</span>
              </div>
            </div>
          </div>
          <WhatNext />
        </aside>
      </div>
    </main>
  );
}
