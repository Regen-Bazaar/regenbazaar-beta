"use client";

import { Icon } from "../../../components/ui/Icon";
import { bpsToPercent } from "../../../lib/partner-share";
import { usd, type PriceAtLevel } from "../../../lib/review-marks";
import { DRAFT_TICKS, type DraftContent, type DraftTick } from "../../../lib/review-draft";
import { CleanupCheck, type CleanupResult } from "../../../components/verify/CleanupCheck";

export type PartnerOption = { id: string; name: string; feeBps: number; active: boolean; status: string };
export type Counted = { pagesSaved: number; earlierVerified: number; warnings: number };

// Today's proof levels P1 to P4 under the names of the approved mock-ups. The scale itself is not changed here.
export const LEVELS: { level: "P1" | "P2" | "P3" | "P4"; n: number; name: string; what: string; group: string }[] = [
  { level: "P1", n: 1, name: "Public trace", what: "one public link from the period", group: "Basic verification" },
  { level: "P2", n: 2, name: "Dated and placed", what: "photos with date and place, or two independent traces; clean checks", group: "Basic verification" },
  { level: "P3", n: 3, name: "Confirmed by a second party", what: "partner, school, authority, or 3 earlier verified impacts", group: "Independent confirmation" },
  { level: "P4", n: 4, name: "Measured by a third party", what: "instrument, lab, registry", group: "Independent confirmation" },
];
export const levelName = (p: string | null | undefined) => LEVELS.find((l) => l.level === p);

const TICK_TEXT: Record<DraftTick, string> = {
  photos_date_place: "Photos show the date and the place",
  sources_independent: "The sources are independent of each other",
  second_party: "A second party confirms in its own name",
};

export const EDITION_LINE = "Level 1: 25 editions on sale. Level 2 or higher: all 100.";

export function Decision({
  loaded,
  v02,
  draft,
  onDraft,
  savedAt,
  saveError,
  counted,
  prices,
  partners,
  busy,
  error,
  onDecide,
  onAddNote,
  notes,
  others,
  cleanup,
}: {
  loaded: boolean;
  v02: boolean;
  draft: DraftContent;
  onDraft: (d: DraftContent) => void;
  savedAt: string | null;
  saveError: string;
  counted: Counted;
  prices: PriceAtLevel[];
  partners: PartnerOption[];
  busy: "" | "approve" | "reject" | "request_info" | "note";
  error: string;
  onDecide: (d: "approve" | "reject" | "request_info") => void;
  onAddNote: () => void;
  notes: { id: string; at: string; by: string; body: string }[];
  others: { by: string; savedAt: string }[];
  cleanup: { shown: boolean; result: CleanupResult | null; checking: boolean; onCheck: () => void };
}) {
  const set = (patch: Partial<DraftContent>) => onDraft({ ...draft, ...patch });
  const toggle = (t: DraftTick) => set({ ticks: draft.ticks.includes(t) ? draft.ticks.filter((x) => x !== t) : [...draft.ticks, t] });
  const priceOf = (l: string) => prices.find((p) => p.level === l);
  const fact = (ok: boolean, warn: boolean, text: string) => (
    <li className="vf-fact">
      <span className={`vf-box ${ok ? "vf-box-on" : ""} ${warn ? "vf-box-warn" : ""}`} aria-hidden="true">
        <Icon name={warn ? "alert" : ok ? "check" : "minus"} />
      </span>
      {text}
    </li>
  );
  return (
    <section id="decision" className="vf-sec vf-decision" aria-labelledby="decision-h" aria-busy={!loaded}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="decision-h">Your decision</h2>
        <span className={`text-sm ${saveError ? "text-danger" : "text-subtle"}`} role="status">
          {saveError ? (
            saveError
          ) : savedAt ? (
            <span className="vf-saved">
              <Icon name="check" /> Draft saved {new Date(savedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
            </span>
          ) : (
            "Draft saves by itself"
          )}
        </span>
      </div>
      {others.length > 0 && (
        <p className="hint !mt-0">
          <Icon name="users" />
          <span>{others.map((o) => `${o.by} has a draft (${new Date(o.savedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })})`).join("; ")}.</span>
        </p>
      )}

      <fieldset disabled={!loaded} className="contents">
      {v02 && (
        <div className="card flex flex-col gap-2 p-4">
          <div className="text-sm text-subtle">Counted for you</div>
          <ul className="flex flex-col gap-2">
            {fact(counted.pagesSaved > 0, false, `${counted.pagesSaved} proof link${counted.pagesSaved === 1 ? "" : "s"} opened and saved`)}
            {fact(counted.earlierVerified > 0, false, `${counted.earlierVerified} earlier verified impact${counted.earlierVerified === 1 ? "" : "s"} from this creator`)}
            {fact(counted.warnings === 0, counted.warnings > 0, counted.warnings ? `${counted.warnings} automatic warning${counted.warnings === 1 ? "" : "s"} to look at` : "no automatic warnings")}
          </ul>
          <div className="mt-1 text-sm text-subtle">You tick what you have seen</div>
          <ul className="flex flex-col gap-1">
            {DRAFT_TICKS.map((t) => (
              <li key={t}>
                <label className="vf-tick">
                  <input type="checkbox" checked={draft.ticks.includes(t)} onChange={() => toggle(t)} />
                  {TICK_TEXT[t]}
                </label>
              </li>
            ))}
          </ul>
          <p className="hint !mt-0">Your ticks are kept with your draft to help you choose. No rule turns them into a level yet.</p>
        </div>
      )}

      {v02 && (
        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Proof level">
          {LEVELS.map((l, i) => {
            const p = priceOf(l.level);
            const on = draft.level === l.level;
            return (
              <div key={l.level}>
                {(i === 0 || LEVELS[i - 1].group !== l.group) && <div className="mb-2 mt-1 text-sm text-subtle">{l.group}</div>}
                <button type="button" role="radio" aria-checked={on} className={`vf-level ${on ? "vf-level-on" : ""}`} onClick={() => set({ level: on ? "" : l.level })}>
                  <span className="vf-level-n">{l.n}</span>
                  <span className="min-w-0 flex-1 text-left">
                    <b>{l.name}</b>
                    <span className="block text-sm text-subtle">{l.what}</span>
                  </span>
                  {p && <span className="shrink-0 text-sm tabular-nums">{usd(p.perEditionUsd)} each</span>}
                </button>
              </div>
            );
          })}
          <p className="hint">
            <Icon name="wallet" />
            <span>The level sets the price of all 100 editions and the creator&apos;s points. Choose the level by the evidence alone.</span>
          </p>
          <p className="hint !mt-0">
            <Icon name="grid" />
            <span>{EDITION_LINE}</span>
          </p>
        </div>
      )}

      {partners.length > 0 && (
        <label>
          <span className="field-label">Partner</span>
          <select value={draft.partnerId} onChange={(e) => set({ partnerId: e.target.value })} className="field">
            <option value="">No partner</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}, {bpsToPercent(p.feeBps)} of each sale
              </option>
            ))}
          </select>
        </label>
      )}

      {cleanup.shown && (
        <CleanupCheck
          source={draft.cleanup?.source ?? "celo-submission-v1"}
          id={draft.cleanup?.id ?? ""}
          onChange={(next) => set({ cleanup: next })}
          result={cleanup.result}
          checking={cleanup.checking}
          onCheck={cleanup.onCheck}
        />
      )}

      <label>
        <span className="field-label">Reason, shown publicly</span>
        <textarea
          value={draft.reason}
          onChange={(e) => set({ reason: e.target.value })}
          rows={4}
          maxLength={2000}
          className="field"
          placeholder="What you checked and why this level"
          aria-describedby="reason-hint"
        />
        <span id="reason-hint" className="hint">
          The creator and buyers read it on the impact page. Required to ask for more proof and to reject.
        </span>
      </label>

      <div>
        <label>
          <span className="field-label">Note for the team</span>
          <textarea value={draft.note} onChange={(e) => set({ note: e.target.value })} rows={2} maxLength={4000} className="field" placeholder="Add a note" />
        </label>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <span className="hint !mt-0">Only validators see it. It is added with your decision, or now:</span>
          <button type="button" className="textlink" onClick={onAddNote} disabled={busy !== "" || !draft.note.trim()}>
            {busy === "note" ? "Saving…" : "Add the note now"}
          </button>
        </div>
        {notes.length > 0 && (
          <ul className="mt-2 flex flex-col gap-2">
            {notes.map((n) => (
              <li key={n.id} className="rounded-xl bg-raised px-3 py-2 text-[0.9375rem]">
                <div className="text-sm text-subtle">
                  {n.by}, {new Date(n.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </div>
                <div className="whitespace-pre-wrap break-words">{n.body}</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && (
        <p className="errtxt" role="alert">
          <Icon name="alert" />
          <span>{error}</span>
        </p>
      )}
      <div className="flex flex-col gap-2">
        <button onClick={() => onDecide("approve")} disabled={busy !== ""} className="btn btn-primary btn-block">
          <Icon name="check" />
          {busy === "approve" ? "Recording on the network…" : "Verify and list"}
        </button>
        {v02 && (
          <button onClick={() => onDecide("request_info")} disabled={busy !== ""} className="btn btn-secondary btn-block">
            {busy === "request_info" ? "Sending…" : "Ask for more proof"}
          </button>
        )}
        <button onClick={() => onDecide("reject")} disabled={busy !== ""} className="btn btn-danger btn-block">
          {busy === "reject" ? "Sending…" : "Reject"}
        </button>
      </div>
      </fieldset>
      <p className="hint !mt-0">
        <Icon name="alert" />
        <span>Asking for proof and rejecting need a reason for the creator. The creator is not notified by itself: the reason shows on the public page.</span>
      </p>
    </section>
  );
}
