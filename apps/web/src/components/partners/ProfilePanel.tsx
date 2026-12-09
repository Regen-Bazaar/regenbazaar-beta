"use client";

// The partner's public page, as visitors see it, and the owners' way to change it (step 10). A change waits for an admin
// to read it; until then the page keeps its old text. Members read only.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Cabinet } from "../../lib/partner-cabinet";
import type { MemberRole } from "../../lib/partner-members";
import { PROFILE_LIMITS } from "../../lib/partner-profile-limits";
import { Icon } from "../ui/Icon";
import { SplitBar } from "../impact/parts";
import { PartnerLogo } from "./PartnerBits";

type Data = Cabinet & { wallet: string; role: MemberRole };
const stamp = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

async function post(id: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/partner/${id}/profile`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(out.error ?? "Our server did not answer. Nothing was saved.");
}

function Visitors({ data }: { data: Data }) {
  const p = data.profile;
  const editions = data.sales ? data.sales.editions : null;
  return (
    <section className="sec">
      <h2>What visitors see</h2>
      <div className="card pc-pad flex flex-col gap-3">
        <div className="walletbox">
          <PartnerLogo partner={data.partner} />
          <b>{data.partner.name}</b>
        </div>
        {p.description && <p>{p.description}</p>}
        {p.checksText && (
          <div>
            <h3 className="font-semibold">What it checks</h3>
            <p>{p.checksText}</p>
          </div>
        )}
        <div className="btn-row">
          <span className="inline-flex items-center gap-2">
            <Icon name="users" />
            Brings its members
          </span>
          {p.countries.length > 0 && (
            <span className="inline-flex items-center gap-2">
              <Icon name="pin" />
              {p.countries.join(", ")}
            </span>
          )}
        </div>
        <div className="btn-row">
          <span className="inline-flex items-center gap-2">
            <Icon name="store" />
            {data.onSale} {data.onSale === 1 ? "impact" : "impacts"} on sale
          </span>
          <span className="inline-flex items-center gap-2">
            <Icon name="grid" />
            {editions ?? "–"} editions bought
          </span>
        </div>
        {p.website && (
          <a className="textlink self-start" href={p.website} rel="noopener noreferrer" target="_blank">
            {p.website}
          </a>
        )}
        <div className="psplit">
          <span>When an edition is sold</span>
          <SplitBar partner={{ name: "Partner", feeBps: data.partner.feeBps }} />
        </div>
        {data.partner.publicPath && (
          <Link className="textlink pc-start" href={data.partner.publicPath}>
            <Icon name="eye" />
            See your public page
          </Link>
        )}
      </div>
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
  const owners = data.members.filter((m) => m.role === "owner").map((m) => m.name);
  // "Your changes are on your page": shown the first time an owner looks after publishing, then it goes.
  const pubKey = owner && !pending && data.profile.publishedAt ? `rb_profile_pub_seen:${data.partner.id}:${data.profile.publishedAt}` : "";
  const showPub = useMemo(() => {
    if (!pubKey) return false;
    try {
      return window.localStorage.getItem(pubKey) === null;
    } catch {
      return true;
    }
  }, [pubKey]);
  useEffect(() => {
    if (!pubKey) return;
    try {
      window.localStorage.setItem(pubKey, "1");
    } catch {}
  }, [pubKey]);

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
  const Field = ({ label, value }: { label: string; value: string }) => (
    <>
      <span className="pc-sub">{label}</span>
      <p className="pc-val">{value}</p>
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      {waiting && pending && (
        <div className="note">
          <Icon name="clock" />
          <div>
            <b>Regen Bazaar is reading your changes</b>
            Sent {stamp(pending.sentAt)} by {pending.sentBy}. Your page shows the old text until then. Usually 2 days.
            {owner && (
              <div className="mt-3">
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run({ action: "withdraw" })}>
                  <Icon name="undo" />
                  Take the changes back
                </button>
                <span className="pc-sub mt-2">To change something, take them back, edit and send again.</span>
              </div>
            )}
            {error && <span className="errtxt block mt-2">{error}</span>}
          </div>
        </div>
      )}
      {showPub && data.profile.publishedAt && (
        <div className="note note-ok">
          <Icon name="check" />
          <div>
            <b>Your changes are on your page</b>
            Published {stamp(data.profile.publishedAt)}.
          </div>
        </div>
      )}
      {refused && owner && (
        <div className="note note-bad">
          <Icon name="x" />
          <div>
            <b>Your changes were not published</b>
            <span className="pc-quote block">“{refused.reason}”</span>
            Your text is kept below. Change it and send it again.
          </div>
        </div>
      )}
      {!owner ? (
        <>
          <Visitors data={data} />
        <div className="note">
          <Icon name="users" />
          <div>
            <b>Owners change this page</b>
            {owners.length ? `Ask ${owners.join(" or ")} if something is wrong.` : "Ask Regen Bazaar if something is wrong."}
          </div>
        </div>
      
        </>
      ) : (
      <div className="pc-cols even">
        <section className="sec">
          {waiting && pending && (
            <>
              <h2>What you sent</h2>
              <div className="card pc-pad">
                <Field label="What you do" value={pending.description} />
                <Field label="What you check" value={pending.checksText ?? "Nothing"} />
                <Field label="Website" value={pending.website ?? "None"} />
                <Field label="Countries" value={pending.countries.length ? pending.countries.join(", ") : "None"} />
              </div>
            </>
          )}
          {!waiting && owner && (
            <>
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
                <div className="pc-two-fields">
                  <label>
                    <span className="field-label">Website</span>
                    <input className="field" value={website} maxLength={PROFILE_LIMITS.website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://" />
                  </label>
                  <label>
                    <span className="field-label">Countries</span>
                    <input className="field" value={countries} onChange={(e) => setCountries(e.target.value)} placeholder="Vietnam, Thailand" />
                  </label>
                </div>
                <p className="hint">
                  <Icon name="lock" />
                  <span>Name, page address and kind of partner are set by Regen Bazaar.</span>
                </p>
                {error && (
                  <p className="errtxt" role="alert">
                    <Icon name="alert" />
                    <span>{error}</span>
                  </p>
                )}
                <button type="button" className="btn btn-primary btn-block" disabled={busy || !ok} onClick={() => void run({ action: "save", description, checksText: checks, website, countries })}>
                  {busy ? "Sending…" : "Send for review"}
                </button>
                <p className="hint !mt-0">
                  <Icon name="eye" />
                  <span>Regen Bazaar reads them first. Until then your page stays as it is.</span>
                </p>
              </div>
            </>
          )}
        </section>
        <div className="pc-col">
          <Visitors data={data} />
        </div>
      </div>
      )}
    </div>
  );
}
