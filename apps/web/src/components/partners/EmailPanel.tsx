"use client";

// "Your email" on the team tab: one address per person, confirmed by a link, three optional switches, one button to remove
// it (partner-notifications 3). Only the signed-in person reads their own address here.
import { useCallback, useEffect, useState } from "react";
import { Icon } from "../ui/Icon";
import { FIXED_LINE_TEXT } from "../../lib/partner-notice-text";

interface Own {
  address: string | null;
  pending: string | null;
  failing: boolean;
  linkEndsAt: string | null;
  switches: { claims: boolean; profile: boolean; impacts: boolean };
}

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";

const OPTIONAL: [keyof Own["switches"], string][] = [
  ["claims", "An impact creator named your partner and an impact waits for an answer"],
  ["profile", "Your public page was read: published or refused"],
  ["impacts", "A claimed impact was verified, rejected or withdrawn"],
];

export function EmailPanel() {
  const [own, setOwn] = useState<Own | null>(null);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/partner/email", { cache: "no-store" });
      if (r.ok) setOwn((await r.json()) as Own);
    } catch {
      /* the panel stays hidden until it can be read */
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/partner/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const out = (await r.json().catch(() => ({}))) as { error?: string; mail?: string };
      if (!r.ok) {
        setError(out.error ?? "Our server did not answer. Nothing was changed.");
        return null;
      }
      return out;
    } catch {
      setError("Our server did not answer. Nothing was changed.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function give(address: string) {
    const out = await post({ action: "give", email: address });
    if (!out) return;
    setNote(out.mail === "queued" ? "The link is on its way. It can take a few minutes. Open it and press the button." : "");
    setEditing(false);
    setText("");
    await load();
  }

  if (!own) return null;
  const shown = own.pending ?? null;
  const form = !own.address && !shown ? true : editing;

  return (
    <section className="sec" aria-labelledby="pc-email-h">
      <h2 id="pc-email-h">Your email</h2>
      <div className="card pc-pad">
        <p className="hint !mt-0">
          <Icon name="chat" />
          <span>Optional. We write to this address when something happens to a partner you belong to, for example a payout wallet change was asked.</span>
        </p>

        {own.address && !editing && (
          <p>
            <b className="break-all">{own.address}</b>, confirmed
          </p>
        )}
        {own.failing && (
          <div className="note note-bad">
            <Icon name="alert" />
            <div>
              <b>This address does not work</b>
              The mail server refused it three times, so we stopped writing to it. Use another address.
            </div>
          </div>
        )}
        {shown && !editing && (
          <div className="note">
            <Icon name="alert" />
            <div>
              <b>Waiting for you to confirm {shown}</b>
              Open the link we sent. It works once{own.linkEndsAt ? `, until ${when(own.linkEndsAt)}` : ""}.
              {own.address && <span className="block">Until then we keep writing to {own.address}.</span>}
            </div>
          </div>
        )}
        {note && !shown && <p className="text-subtle">{note}</p>}
        {note && shown && <p className="text-subtle">{note}</p>}

        {form && (
          <label className="flex flex-col gap-1.5">
            <span className="field-label">{own.address ? "New address" : "Email address"}</span>
            <input className="field" type="email" inputMode="email" autoComplete="email" maxLength={254} value={text} onChange={(e) => (setText(e.target.value), setError(""))} placeholder="name@example.com" aria-invalid={!!error} />
          </label>
        )}
        {error && (
          <p role="alert" className="note note-bad">
            <Icon name="alert" />
            <span>{error}</span>
          </p>
        )}

        <div className="btn-row">
          {form ? (
            <>
              {editing && (
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => (setEditing(false), setText(""), setError(""))}>
                  Cancel
                </button>
              )}
              <button type="button" className="btn btn-primary" disabled={busy || text.trim().length < 6} onClick={() => void give(text)}>
                <Icon name="check" />
                Send me a link
              </button>
            </>
          ) : (
            <>
              {shown && (
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void give(shown)}>
                  Send the link again
                </button>
              )}
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setEditing(true)}>
                {own.address ? "Change the address" : "Use another address"}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={async () => {
                  if (await post({ action: "remove" })) (setNote(""), setEditing(false), await load());
                }}
              >
                <Icon name="trash" />
                Remove my address
              </button>
            </>
          )}
        </div>

        {own.address && (
          <fieldset className="flex flex-col gap-1" disabled={busy}>
            <legend className="field-label">Also tell me when</legend>
            {OPTIONAL.map(([key, label]) => (
              <label key={key} className="flex min-h-[44px] items-start gap-2.5">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={own.switches[key]}
                  onChange={async (e) => {
                    const next = { ...own.switches, [key]: e.target.checked };
                    if (await post({ action: "switches", ...next })) setOwn({ ...own, switches: next });
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
            <p className="text-subtle">Always sent, cannot be switched off: a payout wallet change, stopped sales, a change of the team, and a pause or the end of the partnership.</p>
          </fieldset>
        )}

        <p className="hint">
          <Icon name="lock" />
          <span>
            We use this address only for notices about the partners you belong to. Nobody else on your team sees it, and Regen Bazaar staff see only whether it is confirmed. Remove it at any time and it is deleted. {FIXED_LINE_TEXT}
          </span>
        </p>
      </div>
    </section>
  );
}
