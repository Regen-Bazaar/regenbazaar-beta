"use client";

import { useEffect, useState } from "react";
import type { ProofFlag } from "@rb/impact-engine";
import { sharedHeaders } from "../../components/ValidatorBar";
import { Icon, type IconName } from "../../components/ui/Icon";
import { safeHref } from "../../lib/safe-link";
import type { ProofCheck } from "./ReviewV02";

export type StoredPage = {
  kind: "proof" | "photo";
  url: string;
  fetchedAt: string;
  httpStatus: number | null;
  contentType: string | null;
  sha256: string | null;
  bytes: number | null;
  truncated: boolean;
  reader: "ai" | "pattern" | "none";
  error: string | null;
  text: string | null; // untrusted page text: shown as text only
};

const MARK: Record<string, string> = { ok: "", warn: "mark-warn", fail: "mark-bad" };
const MARK_ICON: Record<string, IconName> = { ok: "check", warn: "alert", fail: "x" };

function readerText(p: StoredPage | undefined): string {
  if (!p) return "not fetched yet";
  if (p.error) return "could not be opened";
  if (p.reader === "ai") return "text read by the AI page reader";
  if (p.reader === "pattern") return "text read by pattern matching only (the AI page reader did not answer)";
  return "fingerprint only (an image, a file, or no readable text)";
}

/** "facebook.com/greencoast/posts/8841" from a full address; the raw text when it is not a web address. */
function hostPath(u: string): string {
  try {
    const x = new URL(u);
    const path = x.pathname.length > 40 ? `${x.pathname.slice(0, 18)}…${x.pathname.slice(-18)}` : x.pathname;
    return `${x.hostname.replace(/^www\./, "")}${path === "/" ? "" : path}`;
  } catch {
    return u.slice(0, 60);
  }
}
function linkIcon(u: string, kind: "proof" | "photo", p?: StoredPage): IconName {
  if (kind === "photo" || /^image\//.test(p?.contentType ?? "")) return "camera";
  if (/\.pdf($|\?)/i.test(u) || /pdf/.test(p?.contentType ?? "")) return "doc";
  return "link";
}

/** Proof links and photo links with the automatic checks, the stored page text and the place names field. */
export function Evidence({
  id,
  proofLinks,
  photoLinks,
  checks,
  pages,
  placeNames,
  proofStatus,
  onChanged,
}: {
  id: string;
  proofLinks: string[];
  photoLinks: string[];
  checks: ProofCheck[] | null;
  pages: StoredPage[];
  placeNames: string[];
  proofStatus: string;
  onChanged: () => void;
}) {
  const [places, setPlaces] = useState(placeNames.join(", "));
  const [busy, setBusy] = useState<"" | "check" | "places">("");
  const [error, setError] = useState("");
  // Reset only when the saved names really change; a reload that returns the same names must not wipe what is being typed.
  const savedKey = placeNames.join(", ");
  useEffect(() => setPlaces(savedKey), [savedKey]);
  const all = [...proofLinks.map((u) => ({ u, kind: "proof" as const })), ...photoLinks.filter((u) => !proofLinks.includes(u)).map((u) => ({ u, kind: "photo" as const }))];
  const names = () => places.split(",").map((p) => p.trim()).filter(Boolean).slice(0, 5);
  const saved = pages.filter((p) => !p.error).length;
  const lastFetch = pages.map((p) => p.fetchedAt).sort().at(-1);

  async function call(kind: "check" | "places") {
    setBusy(kind);
    setError("");
    const res =
      kind === "check"
        ? await fetch(`/api/submissions/${id}/proof`, { method: "POST", headers: { "content-type": "application/json", ...sharedHeaders() }, body: JSON.stringify({ placeNames: names() }) })
        : await fetch(`/api/review/${id}/places`, { method: "PUT", headers: { "content-type": "application/json", ...sharedHeaders() }, body: JSON.stringify({ placeNames: names() }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setError(body.error ?? "failed");
    setBusy("");
    onChanged();
  }

  return (
    <section id="evidence" className="vf-sec" aria-labelledby="evidence-h">
      <div className="vf-sec-head">
        <div>
          <h2 id="evidence-h">Evidence</h2>
          <p className="vf-sub">
            {all.length} source{all.length === 1 ? "" : "s"}
            {lastFetch ? `, ${saved} cop${saved === 1 ? "y" : "ies"} saved ${new Date(lastFetch).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}
          </p>
        </div>
        {all.length > 0 && (
          <button type="button" onClick={() => call("check")} disabled={busy !== "" || proofStatus === "running"} className="btn btn-secondary btn-sm">
            <Icon name="refresh" />
            {busy === "check" || proofStatus === "running" ? "Checking…" : checks ? "Check again" : "Check links"}
          </button>
        )}
      </div>
      {all.length === 0 && (
        <div className="note note-bad">
          <Icon name="alert" />
          <div>
            <b>No proof links</b>
            Without a public trace the impact cannot be listed (level 0).
          </div>
        </div>
      )}
      {proofStatus === "running" && <p className="hint">Checks running. You can read the claim meanwhile; this part updates by itself.</p>}
      {proofStatus === "none" && all.length > 0 && <p className="hint">Not checked yet. Checks start when an impact is opened; press the button if the site limit postponed them.</p>}
      {error && <p className="errtxt">{error}</p>}
      {all.length > 0 && (
        <div className="card vf-table !mt-0">
          {all.map(({ u, kind }) => {
            const r = checks?.find((x) => x.url === u);
            const p = pages.find((x) => x.url === u);
            const href = safeHref(u);
            const failed = !!(p?.error || r?.error);
            return (
              <div key={u} className="vf-row vf-ev">
                <span className="icbox" aria-hidden="true">
                  <Icon name={linkIcon(u, kind, p)} />
                </span>
                <div className="min-w-0">
                  <div className="vf-title">
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc" className="link break-all">
                        {hostPath(u)}
                      </a>
                    ) : (
                      <span className="break-all">{hostPath(u)}</span>
                    )}
                  </div>
                  <div className="vf-sub">
                    {kind === "photo" ? "photo or video link" : "proof link"}, {readerText(p)}
                    {p?.truncated ? ", only the first 1 MB was fingerprinted" : ""}
                  </div>
                  <div className="vf-marks">
                    {failed && (
                      <span className="mark mark-bad">
                        <Icon name="lock" />
                        could not be opened, no copy saved
                      </span>
                    )}
                    {r && !failed && r.flags.length === 0 && <span className="mark mark-warn">saved, nothing to compare</span>}
                    {r?.flags.map((f: ProofFlag, i: number) => (
                      <span key={i} className={`mark ${MARK[f.severity] ?? "mark-warn"} !whitespace-normal`}>
                        <Icon name={MARK_ICON[f.severity] ?? "alert"} />
                        {f.detail}
                      </span>
                    ))}
                  </div>
                  {p?.text && (
                    <details className="mt-2">
                      <summary className="textlink cursor-pointer !min-h-0 text-sm">Stored page text ({p.text.length.toLocaleString("en-US")} characters, private)</summary>
                      <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-raised p-3 text-sm text-muted">{p.text}</pre>
                    </details>
                  )}
                  {r?.sha256 && <div className="mt-1 font-mono text-xs text-subtle">fingerprint {r.sha256.slice(0, 16)}… · {r.checkedAt.slice(0, 16).replace("T", " ")}</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {all.length > 0 && (
        <div>
          <label className="field-label" htmlFor={`pl-${id}`}>
            Place names to look for on the pages
          </label>
          <div className="flex flex-wrap gap-2">
            <input id={`pl-${id}`} value={places} onChange={(e) => setPlaces(e.target.value)} maxLength={400} placeholder="Haad Rin, Koh Phangan" className="field min-w-0 flex-1" />
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== ""} onClick={() => call("places")}>
              {busy === "places" ? "Saving…" : "Save and compare"}
            </button>
          </div>
          <p className="hint">Up to 5, separated by commas. Saving compares the stored page text again; it opens no page and asks no AI.</p>
        </div>
      )}
      <p className="hint">
        <Icon name="alert" />
        <span>Marks inform you. They never set the level or the score.</span>
      </p>
    </section>
  );
}
