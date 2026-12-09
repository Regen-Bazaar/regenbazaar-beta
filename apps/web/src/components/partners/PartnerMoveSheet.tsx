"use client";

// Admin: the sheet for each change of a partner's state (step 8). The reason is part of what the admin's wallet signs,
// so it is cleaned here the same way the server cleans it.
import { useState } from "react";
import type { Move } from "../../lib/partner-state";
import { STATE_REASON_MAX } from "../../lib/partner-state-text";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";

export const cleanText = (v: string) => v.replace(/\s+/g, " ").trim();
const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const COPY: Record<Move, { title: (name: string) => string; button: string; keep: string; reason: "none" | "optional" | "required"; label: string; placeholder?: string }> = {
  close: { title: (name) => `Pause new impacts for ${name}?`, button: "Sign and pause", keep: "Keep it open", reason: "optional", label: "Reason, the partner reads it (if you want to say)" },
  reopen: { title: (name) => `Open new impacts for ${name} again?`, button: "Sign and open", keep: "Keep it paused", reason: "none", label: "" },
  suspend: { title: (name) => `Stop the sales of ${name}?`, button: "Sign and stop the sales", keep: "Keep them on sale", reason: "required", label: "Reason, for the partner and its creators", placeholder: "What you found and what you are checking" },
  resume: { title: (name) => `Resume the sales of ${name}?`, button: "Sign and resume", keep: "Keep them stopped", reason: "none", label: "" },
  end: { title: (name) => `End the partnership with ${name}?`, button: "Sign and end", keep: "Keep the partner", reason: "required", label: "Reason, the partner reads it" },
};

export function PartnerMoveSheet({ move, name, selling, creators, busy, error, run, onClose }: { move: Move | null; name: string; selling: number; creators: number; busy: boolean; error: string; run: (move: Move, reason: string) => Promise<boolean>; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const c = move ? COPY[move] : null;
  const text = cleanText(reason);
  const ok = !c || (c.reason === "required" ? text.length >= 5 : text.length === 0 || text.length >= 5);
  const close = () => {
    setReason("");
    onClose();
  };
  return (
    <Sheet open={!!move} onClose={close} title={c && move ? c.title(name) : ""}>
      {c && move && (
        <div className="flex flex-col gap-3.5">
          {move === "suspend" && (
            <div className="note note-bad">
              <Icon name="alert" />
              <div>
                <b>{n(creators, "creator stops", "creators stop")} earning</b>
                {n(selling, "impact", "impacts")} on sale stop selling. Use this for suspected fraud or a stolen wallet. For new impacts only, use “Pause new impacts”. A purchase already started can still finish within an hour.
              </div>
            </div>
          )}
          {move === "end" && (
            <ul className="card pc-facts">
              <li>
                <Icon name="store" />
                {n(selling, "impact goes", "impacts go")} on selling and paying it
              </li>
              <li>
                <Icon name="users" />
                Creators can no longer pick it
              </li>
              <li>
                <Icon name="lock" />
                This cannot be undone
              </li>
            </ul>
          )}
          {move === "resume" && <p className="text-muted">Its impacts can be bought again.</p>}
          {move === "reopen" && <p className="text-muted">Creators can pick it again.</p>}
          {c.reason !== "none" && (
            <label>
              <span className="field-label">{c.label}</span>
              <textarea className="field" rows={3} placeholder={c.placeholder} maxLength={STATE_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          {error && <p className="errtxt">{error}</p>}
          <button
            type="button"
            className={`btn btn-block ${move === "suspend" || move === "end" ? "btn-danger" : "btn-primary"}`}
            disabled={busy || !ok}
            onClick={async () => {
              if (await run(move, text)) close();
            }}
          >
            <Icon name="sign" />
            {busy ? "Confirm in your wallet…" : c.button}
          </button>
          <button type="button" className="textlink self-center" onClick={close}>
            {c.keep}
          </button>
        </div>
      )}
    </Sheet>
  );
}
