"use client";

import { useState } from "react";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { STEPS } from "../../lib/tokenize/form";
import { savedText, type Draft } from "../../lib/tokenize/draft";

const NEEDS = [
  ["text", "What you did, in your words"],
  ["pin", "Place and dates"],
  ["camera", "Photos or links"],
  ["wallet", "A wallet to be paid"],
] as const;

function facts(d: Draft): string {
  const n = d.form.actions.length;
  const l = d.form.links.length;
  const p = d.form.photos.length;
  return [`step ${d.step + 1} of ${STEPS.length}`, n ? `${n} ${n === 1 ? "action" : "actions"}` : "", p ? `${p} ${p === 1 ? "photo" : "photos"}` : "", l ? `${l} ${l === 1 ? "link" : "links"}` : ""]
    .filter(Boolean)
    .join(", ");
}

/** The start screen when this device holds a draft: continue it, start a new impact, or remove it. */
export function DraftStart({
  drafts,
  onContinue,
  onNew,
  onRemove,
}: {
  drafts: Draft[];
  onContinue: (d: Draft) => void;
  onNew: () => void;
  onRemove: (d: Draft) => void;
}) {
  const [asking, setAsking] = useState<Draft | null>(null);
  return (
    <div className="tk-side tk-narrow" style={{ marginTop: 20 }}>
      {drafts.map((d, i) => (
        <section key={d.id} className="card tk-box" style={{ padding: 16, gap: 14 }} aria-label={`Draft: ${d.form.title.trim() || "no title yet"}`}>
          <div className="tk-draft-top">
            <span className="medal">
              <Icon name="doc" />
            </span>
            <div>
              <b>{i === 0 ? "Continue your draft" : "An earlier draft"}</b>
              <span className="tk-label">{d.form.title.trim() || "No title yet"}</span>
            </div>
          </div>
          <div className="tk-stepper">
            <div className="tk-segs" aria-hidden="true">
              {STEPS.map((s, k) => (
                <i key={s} className={k < d.step ? "on" : k === d.step ? "now" : ""} />
              ))}
            </div>
            <div className="tk-cap">
              <b>{STEPS[d.step]}</b>
              <span>saved {savedText(d.savedAt)}</span>
            </div>
          </div>
          <span className="tk-label">{facts(d)}</span>
          <button type="button" className={`btn ${i === 0 ? "btn-primary" : "btn-secondary"} btn-block`} onClick={() => onContinue(d)}>
            Continue
          </button>
          <button type="button" className="textlink self-center" style={{ color: "var(--rb-danger)" }} onClick={() => setAsking(d)}>
            <Icon name="trash" />
            Remove this draft
          </button>
        </section>
      ))}
      <button type="button" className="btn btn-secondary btn-block" onClick={onNew}>
        <Icon name="plus" />
        Start a new impact
      </button>
      <p className="hint">
        <Icon name="lock" />
        <span>
          The text is kept on this device only; clearing the browser removes it. On another phone or browser you start from an empty form. Starting a new impact keeps
          {drafts.length === 1 ? " this draft" : " these drafts"} here, up to 5. Photos of a draft wait on our server for 7 days.
        </span>
      </p>
      <section className="tk-fld" style={{ gap: 12 }}>
        <h2 className="text-title">What you need</h2>
        <div className="tk-needs">
          {NEEDS.map(([icon, text]) => (
            <span key={icon}>
              <span className="icbox" style={{ borderRadius: "50%" }}>
                <Icon name={icon} />
              </span>
              {text}
            </span>
          ))}
        </div>
        <span className="tk-label text-center">Six short steps, about 10 minutes.</span>
      </section>
      <Sheet open={asking !== null} onClose={() => setAsking(null)} title="Remove this draft?">
        {asking && (
          <div className="tk-side" style={{ gap: 12 }}>
            <div className="tk-draft-top">
              <span className="medal medal-off">
                <Icon name="doc" />
              </span>
              <div>
                <b>Draft: {asking.form.title.trim() || "no title yet"}</b>
                <span className="tk-label">{facts(asking)}</span>
              </div>
            </div>
            <p className="hint">
              <Icon name="alert" />
              <span>
                The text is removed from this device{asking.form.photos.length ? ` and the ${asking.form.photos.length === 1 ? "photo" : `${asking.form.photos.length} photos`} from our server` : ""}. This cannot be
                undone.
              </span>
            </p>
            <button type="button" className="btn btn-primary btn-block" onClick={() => setAsking(null)}>
              Keep the draft
            </button>
            <button
              type="button"
              className="btn btn-danger btn-block"
              onClick={() => {
                onRemove(asking);
                setAsking(null);
              }}
            >
              <Icon name="trash" />
              Remove the draft
            </button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
