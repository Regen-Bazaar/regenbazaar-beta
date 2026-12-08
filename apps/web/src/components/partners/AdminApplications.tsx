"use client";

// Tab "Applications" on /verify/partners, admins only: the queue, one application, decline, invite. Inviting opens the
// invitation sheet with the name filled in; the application itself creates no partner record.
import { useCallback, useEffect, useState } from "react";
import type { AdminApplication } from "../../lib/partner-applications";
import { EmptyCard, SkeletonRows, dateTime, shortDate, shortWallet } from "../verify/parts";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { ApplicationText } from "./ApplicationText";
import "./partners.css";
import "./cabinet.css";

export const isOpenStatus = (a: AdminApplication) => a.status === "new" || a.status === "in_review";

/** The queue. `list` null: not read yet. */
export function useApplications(adminToken: string, enabled: boolean) {
  const [list, setList] = useState<AdminApplication[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    const r = await fetch("/api/partners/applications", { headers: { "x-admin-token": adminToken }, cache: "no-store" }).catch(() => null);
    if (!r?.ok) return setFailed(true);
    setList((await r.json()) as AdminApplication[]);
  }, [adminToken]);
  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);
  return { list, failed, load };
}

const mark = (a: AdminApplication): [string, string, IconName | null] =>
  a.status === "new"
    ? ["new", "mark-warn", null]
    : a.status === "in_review"
      ? [`${a.by ?? "An admin"} is reading`, "mark-q", "eye"]
      : a.status === "offered"
        ? ["invited", "", "link"]
        : ["declined", "mark-bad", "x"];

const cut = (v: string, max: number) => (v.length > max ? `${v.slice(0, max).replace(/\s+\S*$/, "")}…` : v);
// The countries follow the description as a new sentence.
const closed = (v: string) => (/[.!?…]$/.test(v) ? v : `${v}.`);
const sentAtFull = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Rows({ title, rows, open }: { title: string; rows: AdminApplication[]; open: (a: AdminApplication) => void }) {
  if (!rows.length) return null;
  return (
    <section className="sec mt-5 max-w-[900px]">
      <h2>{title}</h2>
      <div className="card pc-cards overflow-hidden">
        {rows.map((a) => {
          const [text, cls, icon] = mark(a);
          return (
            <button key={a.id} type="button" className="pc-row" onClick={() => open(a)}>
              <span className="plogo" aria-hidden="true">
                {a.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0">
                <b>{a.name}</b>
                <span className="label">
                  {closed(cut(a.whoDoes, 70))} {cut(a.countries, 40)}
                </span>
                <span className="vf-marks">
                  <span className={`mark ${cls}`}>
                    {icon && <Icon name={icon} className="ic-sm" />}
                    {text}
                  </span>
                  <span className="mark mark-q">{a.decidedAt ? `answered ${shortDate(a.decidedAt)}` : `sent ${dateTime(a.sentAt)}`}</span>
                </span>
              </span>
              <Icon name="chev" />
            </button>
          );
        })}
      </div>
    </section>
  );
}

const CHECKS = ["The organisation exists", "I opened its record", "Its users or members do the work", "Its words fit our rules"];

function One({ a, adminToken, back, invite, answered }: { a: AdminApplication; adminToken: string; back: () => void; invite: (a: AdminApplication) => void; answered: () => Promise<void> }) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const all = ticked.length === CHECKS.length;

  async function decline() {
    setBusy(true);
    setError("");
    const r = await fetch(`/api/partners/applications/${a.id}`, { method: "POST", headers: { "content-type": "application/json", "x-admin-token": adminToken }, body: JSON.stringify({ action: "decline", reason }) }).catch(() => null);
    const body = r ? ((await r.json().catch(() => ({}))) as { error?: string }) : {};
    setBusy(false);
    if (!r?.ok) return setError(body.error ?? "The answer was not saved. Try again.");
    setDeclining(false);
    await answered();
  }

  return (
    <>
      <button type="button" className="backlink mt-3" onClick={back}>
        <Icon name="back" />
        Applications
      </button>
      <div className="pc-cols mt-2">
        <div className="card pc-pad min-w-0">
          <div className="walletbox">
            <span className="plogo" aria-hidden="true">
              {a.name.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <b>{a.name}</b>
              <span className="label">
                sent {sentAtFull(a.sentAt)} from <span className="font-mono">{shortWallet(a.wallet)}</span>
              </span>
            </div>
          </div>
          <ApplicationText fields={a} contactLabel="Contact, only for admins" />
        </div>
        <div className="pc-col pc-sticky">
          {isOpenStatus(a) ? (
            <>
              <section className="sec">
                <h2>Check before you invite</h2>
                <div className="card pc-pad !gap-1">
                  {CHECKS.map((c) => (
                    <label key={c} className="vf-tick">
                      <input type="checkbox" checked={ticked.includes(c)} onChange={(e) => setTicked(e.target.checked ? [...ticked, c] : ticked.filter((x) => x !== c))} />
                      {c}
                    </label>
                  ))}
                </div>
              </section>
              <button type="button" className="btn btn-primary btn-block" disabled={!all} onClick={() => invite(a)}>
                <Icon name="link" />
                Make an invitation
              </button>
              {!all && (
                <p className="hint !mt-0">
                  <Icon name="list" />
                  <span>Opens when all four are ticked.</span>
                </p>
              )}
              <button type="button" className="btn btn-danger btn-block" onClick={() => (setError(""), setDeclining(true))}>
                Decline
              </button>
            </>
          ) : (
            <div className="card pc-pad">
              <b>
                {a.status === "declined" ? "Declined" : "Invited"}
                {a.decidedAt ? ` on ${shortDate(a.decidedAt)}` : ""}
                {a.by ? ` by ${a.by}` : ""}
              </b>
              {a.status === "declined" && a.reason && <p className="quote">“{a.reason}”</p>}
              {a.status === "offered" && <p className="text-muted">Its partner record is under All partners.</p>}
            </div>
          )}
        </div>
      </div>
      <Sheet open={declining} onClose={() => setDeclining(false)} title={`Decline ${a.name}?`}>
        <div className="flex flex-col gap-4">
          <label>
            <span className="field-label">Reason, the applicant reads it</span>
            <textarea className="field" rows={4} maxLength={600} value={reason} onChange={(e) => setReason(e.target.value)} />
            <span className="hint">
              <Icon name="eye" />
              <span>It shows on their application page. They can change it and send again.</span>
            </span>
          </label>
          {error && (
            <p className="errtxt" role="alert">
              <Icon name="alert" />
              <span>{error}</span>
            </p>
          )}
          <button type="button" className="btn btn-danger btn-block" disabled={busy || reason.trim().length < 10} onClick={() => void decline()}>
            {busy ? "Saving…" : "Decline"}
          </button>
          <button type="button" className="textlink self-center" onClick={() => setDeclining(false)}>
            Back
          </button>
        </div>
      </Sheet>
    </>
  );
}

export function AdminApplications({ queue, adminToken, invite }: { queue: ReturnType<typeof useApplications>; adminToken: string; invite: (a: AdminApplication) => void }) {
  const { list, failed, load } = queue;
  const [openId, setOpenId] = useState<string | null>(null);
  const one = list?.find((a) => a.id === openId) ?? null;

  async function open(a: AdminApplication) {
    setOpenId(a.id);
    window.scrollTo(0, 0);
    if (a.status !== "new") return;
    await fetch(`/api/partners/applications/${a.id}`, { method: "POST", headers: { "content-type": "application/json", "x-admin-token": adminToken }, body: JSON.stringify({ action: "read" }) }).catch(() => null);
    await load();
  }

  if (failed) {
    return (
      <div className="note mt-5" role="alert">
        <Icon name="alert" />
        <div>
          <b>Applications cannot be read just now</b>
          Nothing was changed.
          <button type="button" className="btn btn-secondary btn-sm mt-3 flex w-fit" onClick={() => void load()}>
            <Icon name="refresh" />
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!list) {
    return (
      <div className="mt-5">
        <SkeletonRows n={2} />
      </div>
    );
  }
  if (one) return <One key={one.id} a={one} adminToken={adminToken} back={() => setOpenId(null)} invite={invite} answered={load} />;

  const waiting = list.filter(isOpenStatus);
  return (
    <>
      {waiting.length === 0 && (
        <div className="mt-5">
          <EmptyCard icon="text" title="No application waits for you">
            New ones show here, the oldest first.
          </EmptyCard>
        </div>
      )}
      <Rows title="To answer" rows={waiting} open={(a) => void open(a)} />
      <Rows title="Answered" rows={list.filter((a) => !isOpenStatus(a))} open={(a) => void open(a)} />
    </>
  );
}
