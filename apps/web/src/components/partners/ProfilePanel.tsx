"use client";

// The partner's public page, as visitors see it, and the owners' way to change it (step 10). A change waits for an admin
// to read it; until then the page keeps its old text. Members read only.
import { useState } from "react";
import Link from "next/link";
import type { Cabinet } from "../../lib/partner-cabinet";
import type { MemberRole } from "../../lib/partner-members";
import { PROFILE_LIMITS } from "../../lib/partner-profile-limits";
import { Icon } from "../ui/Icon";

type Data = Cabinet & { wallet: string; role: MemberRole };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

async function post(id: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/partner/${id}/profile`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(out.error ?? "Our server did not answer. Nothing was saved.");
}

function Visitors({ data }: { data: Data }) {
  const p = data.profile;
  return (
    <section className="sec">
      <h2>What visitors see</h2>
      <div className="card pc-pad">
        <b>{data.partner.name}</b>
        {p.description && <p>{p.description}</p>}
        {p.checksText && (
          <>
            <span className="label">What it checks</span>
            <p>{p.checksText}</p>
          </>
        )}
        {p.countries.length > 0 && (
          <>
            <span className="label">Brings its members</span>
            <p>{p.countries.join(", ")}</p>
          </>
        )}
        {p.website && (
          <p>
            <a className="textlink" href={p.website} rel="noopener noreferrer" target="_blank">
              {p.website}
            </a>
          </p>
        )}
        {!p.description && !p.checksText && <p className="hint">Nothing is written on the page yet.</p>}
      </div>
      {data.partner.publicPath && (
        <Link className="textlink pc-start" href={data.partner.publicPath}>
          <Icon name="eye" />
          See your public page
        </Link>
      )}
    </section>
  );
}

export function ProfilePanel({ data, onDone }: { data: Data; onDone: () => void }) {
  const owner = data.role === "owner";
  const pending = data.profile.pending;
  const waiting = pending && !pending.refused;
  const refused = pending?.refused ?? null;
  const base = pending ?? data.profile;
  const [description, setDescription] = useState(base.description ?? "");
  const [checks, setChecks] = useState(base.checksText ?? "");
  const [website, setWebsite] = useState(base.website ?? "");
  const [countries, setCountries] = useState((base.countries ?? []).join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [min, max] = PROFILE_LIMITS.description;
  const ok = description.trim().length >= min && description.trim().length <= max;

  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      await post(data.partner.id, body);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nothing was saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pc-cols even">
      <section className="sec">
        {waiting && pending && (
          <>
            <div className="note">
              <Icon name="calendar" />
              <div>
                <b>Regen Bazaar is reading your changes</b>
                Sent {day(pending.sentAt)} by {pending.sentBy}. Your page shows the old text until then. Usually 2 days.
              </div>
            </div>
            <h2>What you sent</h2>
            <div className="card pc-pad">
              <span className="label">What you do</span>
              <p>{pending.description}</p>
              <span className="label">What you check</span>
              <p>{pending.checksText ?? "Nothing"}</p>
              <span className="label">Website</span>
              <p>{pending.website ?? "None"}</p>
              <span className="label">Countries</span>
              <p>{pending.countries.length ? pending.countries.join(", ") : "None"}</p>
            </div>
            {owner ? (
              <>
                <button type="button" className="btn btn-secondary btn-sm self-start" disabled={busy} onClick={() => void run({ action: "withdraw" })}>
                  Take the changes back
                </button>
                <p className="hint">To change something, take them back, edit and send again.</p>
              </>
            ) : null}
          </>
        )}
        {!waiting && owner && (
          <>
            {refused && (
              <div className="note note-bad">
                <Icon name="alert" />
                <div>
                  <b>Your changes were not published</b>“{refused.reason}” Your text is kept below. Change it and send it again.
                </div>
              </div>
            )}
            <h2>Edit your page</h2>
            <div className="card pc-pad flex flex-col gap-3">
              <label>
                <span className="field-label">What you do</span>
                <textarea className="field" rows={4} maxLength={max} value={description} onChange={(e) => setDescription(e.target.value)} />
              </label>
              <label>
                <span className="field-label">What you check</span>
                <textarea className="field" rows={3} maxLength={PROFILE_LIMITS.checks} value={checks} onChange={(e) => setChecks(e.target.value)} />
              </label>
              <label>
                <span className="field-label">Website</span>
                <input className="field" value={website} maxLength={PROFILE_LIMITS.website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://" />
              </label>
              <label>
                <span className="field-label">Countries</span>
                <input className="field" value={countries} onChange={(e) => setCountries(e.target.value)} placeholder="Vietnam, Thailand" />
              </label>
              <p className="hint">Name, page address and kind of partner are set by Regen Bazaar.</p>
              {error && (
                <p className="errtxt" role="alert">
                  <Icon name="alert" />
                  <span>{error}</span>
                </p>
              )}
              <button type="button" className="btn btn-primary btn-block" disabled={busy || !ok} onClick={() => void run({ action: "save", description, checksText: checks, website, countries })}>
                {busy ? "Sending…" : "Send for review"}
              </button>
              <p className="hint !mt-0">Regen Bazaar reads them first. Until then your page stays as it is.</p>
            </div>
          </>
        )}
        {error && waiting && <p className="errtxt">{error}</p>}
      </section>
      <div className="pc-col">
        <Visitors data={data} />
        {!owner && (
          <p className="hint">
            <Icon name="users" />
            <span>Owners change this page: {data.members.filter((m) => m.role === "owner").map((m) => m.name).join(" or ")}.</span>
          </p>
        )}
      </div>
    </div>
  );
}
