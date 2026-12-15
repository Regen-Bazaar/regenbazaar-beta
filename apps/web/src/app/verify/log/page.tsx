"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ErrorNote } from "../../../components/ErrorNote";
import { ValidatorBar, sharedHeaders, useValidatorMe } from "../../../components/ValidatorBar";
import { Icon, type IconName } from "../../../components/ui/Icon";
import { EmptyCard, SkeletonRows, dateTime } from "../../../components/verify/parts";
import { actionTitle, describeChange } from "../../../lib/log-format";

type Line = {
  id: string;
  createdAt: string;
  actorId: string | null;
  actorName: string | null;
  actorWallet: string | null;
  action: string;
  objectType: string | null;
  objectId: string | null;
  before: unknown;
  after: unknown;
  note: string | null;
  result: string;
  error: string | null;
};
type Member = { id: string; name: string | null; wallet: string };

const ACTIONS = [
  "sign_in", "sign_in_refused", "sign_out", "proof_check", "open_impact", "add_note", "set_place_names", "set_proof_level", "set_esm", "approve", "reject", "request_info",
  "partner_create", "partner_invite", "partner_accept", "partner_activate", "partner_pause", "partner_resume", "partner_close", "partner_reopen", "partner_suspend", "partner_end", "partner_end_ask", "partner_end_cancel", "partner_wallet_request", "partner_profile_update", "partner_profile_withdraw", "partner_profile_approve", "partner_profile_refuse", "partner_wallet_confirm", "partner_wallet_decline", "partner_wallet_cancel", "partner_stop_ask", "partner_detach", "partner_member_add", "partner_member_remove", "validator_add", "validator_remove", "role_change", "first_admin",
  "withdraw_request", "withdraw_approve", "withdraw_reject", "edition_limit_lift", "sales_switch", "sanctions_hit", "sanctions_stale", "photo_hide", "photo_show", "resubmit",
];
const TONE: Record<string, { cls: string; icon: IconName }> = {
  approve: { cls: "", icon: "check" },
  reject: { cls: "mark-bad", icon: "x" },
  request_info: { cls: "mark-warn", icon: "alert" },
  sign_in_refused: { cls: "mark-bad", icon: "lock" },
  validator_remove: { cls: "mark-bad", icon: "users" },
  validator_add: { cls: "", icon: "users" },
  role_change: { cls: "mark-warn", icon: "shield" },
  partner_create: { cls: "", icon: "link" },
  partner_detach: { cls: "mark-warn", icon: "link" },
  partner_invite: { cls: "", icon: "link" },
  partner_accept: { cls: "", icon: "sign" },
  partner_activate: { cls: "", icon: "check" },
  partner_member_add: { cls: "", icon: "users" },
  partner_member_remove: { cls: "mark-warn", icon: "users" },
  partner_pause: { cls: "mark-warn", icon: "lock" },
  partner_suspend: { cls: "mark-bad", icon: "lock" },
  partner_close: { cls: "mark-warn", icon: "pause" },
  partner_end: { cls: "mark-q", icon: "calendar" },
  photo_hide: { cls: "mark-warn", icon: "eyeoff" },
  resubmit: { cls: "", icon: "text" },
};

function ActionMark({ l }: { l: Line }) {
  const t = l.result === "failed" ? { cls: "mark-bad", icon: "alert" as IconName } : (TONE[l.action] ?? { cls: "mark-warn", icon: "clock" as IconName });
  return (
    <span className={`mark ${t.cls} !whitespace-normal`}>
      <Icon name={t.icon} />
      {actionTitle(l.action)}
      {l.result === "failed" ? ", failed" : ""}
    </span>
  );
}

export default function Log() {
  const me = useValidatorMe();
  const [rows, setRows] = useState<Line[]>([]);
  const [team, setTeam] = useState<Member[]>([]);
  const [status, setStatus] = useState<number | null>(null);
  const [person, setPerson] = useState("");
  const [action, setAction] = useState("");
  const [object, setObject] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const seq = useRef(0);
  const isAdmin = me.user?.role === "admin" || me.mode === "shared";

  // The server returns only the reader's own lines to a validator, whatever filter is sent.
  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (person) q.set("person", person);
    if (action) q.set("action", action);
    if (object.trim()) q.set("object", object.trim());
    if (from) q.set("from", new Date(`${from}T00:00:00`).toISOString());
    if (to) q.set("to", new Date(`${to}T23:59:59`).toISOString());
    const mine = ++seq.current; // only the latest filter change may update the list
    try {
      const res = await fetch(`/api/action-log?${q}`, { headers: sharedHeaders() });
      const data = res.ok ? await res.json() : [];
      if (mine !== seq.current) return;
      setStatus(res.status);
      setRows(data);
    } catch {
      if (mine === seq.current) setStatus(0);
    }
  }, [person, action, object, from, to]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (me.user?.role !== "admin") return;
    fetch("/api/validators", { headers: sharedHeaders() }).then((r) => (r.ok ? r.json() : [])).then(setTeam).catch(() => {});
  }, [me.user?.role]);

  const filtered = !!(person || action || object.trim() || from || to);
  return (
    <main className="page-wrap py-8 md:py-12">
      <div className="vf-head">
        <h1>{isAdmin ? "Action log" : "My log"}</h1>
      </div>
      <ValidatorBar me={me} current="log" />
      {status === 401 ? null : (
        <>
          <div className="vf-filters">
            {me.user?.role === "admin" && (
              <select className="field !w-auto" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person">
                <option value="">All people</option>
                {team.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name ?? m.wallet}
                  </option>
                ))}
              </select>
            )}
            <select className="field !w-auto" value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action">
              <option value="">All actions</option>
              {ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {actionTitle(a)}
                </option>
              ))}
            </select>
            <input className="field !w-auto" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <input className="field !w-auto" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
            <label className="vf-search">
              <Icon name="search" />
              <span className="sr-only">Impact or object id</span>
              <input className="field" placeholder="Impact or object id" value={object} onChange={(e) => setObject(e.target.value)} />
            </label>
          </div>
          <p className="mt-4 text-[0.9375rem] text-muted">
            {status === 200 ? `${rows.length}${rows.length === 100 ? "+" : ""} line${rows.length === 1 ? "" : "s"}, newest first. ` : ""}
            {isAdmin ? "Every validator action." : "Your own actions only."} Lines are only added, never edited. Decisions made before personal accounts have no named validator.
          </p>
          {status === 0 && <ErrorNote text="Could not load the log. Check the connection." className="mt-4 text-danger" />}
          {status === null ? (
            <div className="mt-5">
              <SkeletonRows />
            </div>
          ) : rows.length === 0 && status === 200 ? (
            <EmptyCard icon="clock" title={filtered ? "No lines for these filters" : "No actions yet"}>
              {filtered ? "Change or clear a filter." : "Sign-ins, decisions and partner changes appear here as they happen."}
            </EmptyCard>
          ) : rows.length > 0 ? (
            <div className="card vf-table vf-cards">
              <div className="vf-thead vf-l" aria-hidden="true">
                <span>When</span>
                <span>Who</span>
                <span>Action</span>
                <span>Impact or object</span>
              </div>
              {rows.map((l) => {
                const change = describeChange(l);
                return (
                  <div key={l.id} className="vf-row vf-l">
                    <span className="text-[0.9375rem] text-muted">{dateTime(l.createdAt)}</span>
                    <span className="font-semibold">{l.actorName ?? l.actorWallet ?? "shared access code"}</span>
                    <div className="min-w-0">
                      <ActionMark l={l} />
                      {change && <div className="vf-sub break-words">{change}</div>}
                      {l.note && <div className="vf-sub break-words">Reason: {l.note}</div>}
                      {l.error && <div className="vf-sub break-words text-danger">{l.error}</div>}
                    </div>
                    <div className="min-w-0 break-all text-[0.9375rem]">
                      {l.objectId && l.objectType === "impact" ? (
                        <Link href={`/verify/${l.objectId}`} className="link">
                          Open the impact
                        </Link>
                      ) : l.objectId ? (
                        <span className="font-mono text-sm text-subtle">
                          {l.objectType} {l.objectId.slice(0, 8)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      )}
    </main>
  );
}
