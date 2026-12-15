"use client";

// The DeCleanup cleanup behind an impact, in the decision column: the validator types its number, looks at what the
// chain says and at the things to check, then approves. Shown only when the partner DeCleanup is chosen.
import { Icon } from "../ui/Icon";
import { CLEANUP_SOURCES, type CleanupSourceKey } from "../../lib/decleanup/sources";

export interface CleanupView {
  accepted: boolean;
  problem: string | null;
  ownership: "submitter" | "safe_owner" | null;
  name: string;
  status: "pending" | "approved" | "rejected";
  approvedAt: string | null;
  cleanupDate: string | null;
  reportedWeightKg: number | null;
  bags: number | null;
  photos: { label: string; cid: string }[];
  contractUrl: string;
  flags: string[];
}

export type CleanupResult = { key: string; view?: CleanupView; error?: string };

export const cleanupKey = (source: string, id: string) => `${source}:${id}`;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function CleanupCheck({
  source,
  id,
  onChange,
  result,
  checking,
  onCheck,
}: {
  source: CleanupSourceKey;
  id: string;
  onChange: (next: { source: CleanupSourceKey; id: string }) => void;
  result: CleanupResult | null;
  checking: boolean;
  onCheck: () => void;
}) {
  const shown = result && result.key === cleanupKey(source, id) ? result : null;
  const view = shown?.view;
  const line = (warn: boolean, text: string, key: string = text) => (
    <li className="vf-fact" key={key}>
      <span className={`vf-box ${warn ? "vf-box-warn" : "vf-box-on"}`} aria-hidden="true">
        <Icon name={warn ? "alert" : "check"} />
      </span>
      <span className="min-w-0 break-words">{text}</span>
    </li>
  );
  return (
    <div className="card flex flex-col gap-3 p-4">
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
        <label>
          <span className="field-label">Recorded on</span>
          <select className="field" value={source} onChange={(e) => onChange({ source: e.target.value as CleanupSourceKey, id })}>
            {Object.values(CLEANUP_SOURCES).map((s) => (
              <option key={s.key} value={s.key}>
                {s.chainName}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="field-label">Cleanup number</span>
          <input className="field" inputMode="numeric" value={id} maxLength={18} onChange={(e) => onChange({ source, id: e.target.value.replace(/\D/g, "") })} />
        </label>
      </div>
      <button type="button" className="btn btn-secondary btn-block" disabled={!id || checking} onClick={onCheck}>
        <Icon name="search" />
        {checking ? "Reading the chain…" : "Check the cleanup"}
      </button>
      {!id && (
        <p className="hint !mt-0">
          <Icon name="alert" />
          <span>Without a number nothing is registered, and the same cleanup could be sold again. Leave it empty only if this impact is not a recorded DeCleanup cleanup.</span>
        </p>
      )}
      {shown?.error && (
        <p className="errtxt !mt-0" role="alert">
          <Icon name="alert" />
          <span>{shown.error}</span>
        </p>
      )}
      {view && (
        <div className="flex flex-col gap-2" role="status">
          {view.problem ? (
            <p className="errtxt !mt-0">
              <Icon name="alert" />
              <span className="min-w-0 break-words">{view.problem}</span>
            </p>
          ) : null}
          <ul className="flex flex-col gap-2">
            {view.status === "approved" && line(false, `${view.name}: approved by DeCleanup${view.approvedAt ? `, ${day(view.approvedAt)}` : ""}`)}
            {view.ownership && line(false, view.ownership === "submitter" ? "Submitted by the impact creator's wallet" : "Submitted by a Safe the impact creator owns")}
            {view.flags.map((f) => line(true, f))}
          </ul>
          {(view.reportedWeightKg !== null || view.bags !== null) && (
            <p className="text-[0.9375rem] text-muted">
              Written by the organiser: {[view.reportedWeightKg !== null ? `${view.reportedWeightKg} kg` : "", view.bags !== null ? `${view.bags} bags` : "", view.cleanupDate ? `on ${view.cleanupDate}` : ""].filter(Boolean).join(", ")}
            </p>
          )}
          <p className="flex flex-wrap gap-x-4 gap-y-1">
            {view.photos.map((p) => (
              <a key={p.label} className="textlink" href={`https://gateway.pinata.cloud/ipfs/${p.cid}`} target="_blank" rel="noopener noreferrer">
                {p.label} photo
              </a>
            ))}
            <a className="textlink" href={view.contractUrl} target="_blank" rel="noopener noreferrer">
              Contract
            </a>
          </p>
          {view.accepted && (
            <p className="hint !mt-0">
              <Icon name="seal" />
              <span>A DeCleanup record is two photos and one verifier, with the weight as reported. Level 1 fits unless the proof shows more.</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
