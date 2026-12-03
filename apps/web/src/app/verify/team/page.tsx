"use client";

import { useCallback, useEffect, useState } from "react";
import { isAddress } from "viem";
import { ErrorNote } from "../../../components/ErrorNote";
import { ValidatorBar, sharedHeaders, useValidatorMe } from "../../../components/ValidatorBar";
import { Icon } from "../../../components/ui/Icon";
import { Sheet } from "../../../components/ui/Sheet";
import { useWalletSign } from "../../../components/useWalletSign";
import type { TeamAction } from "../../../lib/validator-constants";
import { EmptyCard, SkeletonRows, dateTime, shortWallet } from "../../../components/verify/parts";

type Member = { id: string; wallet: string; name: string | null; role: "validator" | "admin"; active: boolean; removedAt: string | null; createdAt: string };
type LastAction = Record<string, string>;

const roleLabel = (r: string) => (r === "admin" ? "Admin" : "Validator");

export default function Team() {
  const me = useValidatorMe();
  const { signAction } = useWalletSign(me.user?.wallet);
  const [rows, setRows] = useState<Member[] | null>(null);
  const [last, setLast] = useState<LastAction>({});
  const [status, setStatus] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [wallet, setWallet] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"validator" | "admin">("validator");
  const [edit, setEdit] = useState<Member | null>(null);
  const [editRole, setEditRole] = useState<"validator" | "admin">("validator");
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Team data comes only from the admin-only address; a validator's request is refused by the server (403).
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/validators", { headers: sharedHeaders() });
      setStatus(res.status);
      setRows(res.ok ? await res.json() : []);
      if (res.ok) {
        const log = await fetch("/api/action-log?limit=200", { headers: sharedHeaders() }).catch(() => null);
        if (log?.ok) {
          const lines = (await log.json()) as { actorId: string | null; createdAt: string }[];
          const m: LastAction = {};
          for (const l of lines) if (l.actorId && !m[l.actorId]) m[l.actorId] = l.createdAt;
          setLast(m);
        }
      }
    } catch {
      setError("Could not load the team. Check the connection and reload.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // Adding a member, changing a role and removing a member are signed by the admin's wallet (personal sign-in).
  async function call(key: string, url: string, method: string, body: Record<string, unknown>, action?: TeamAction): Promise<boolean> {
    setBusy(key);
    setError("");
    let ok = false;
    try {
      if (action && me.mode === "personal") body = { ...body, signed: await signAction(action) };
      const res = await fetch(url, { method, headers: { "content-type": "application/json", ...sharedHeaders() }, body: JSON.stringify(body) });
      ok = res.ok;
      if (!res.ok) setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "failed");
    } catch (e) {
      setError(e instanceof Error && e.message && !(e instanceof TypeError) ? e.message : "Request failed. Check the connection and try again.");
    } finally {
      setBusy("");
    }
    await load();
    return ok;
  }

  const denied = status === 401 || status === 403;
  const active = (rows ?? []).filter((m) => m.active);
  const removed = (rows ?? []).filter((m) => !m.active);
  const openEdit = (m: Member) => {
    setEdit(m);
    setEditRole(m.role);
    setConfirmRemove(false);
  };

  return (
    <main className="page-wrap py-8 md:py-12">
      <div className="vf-head">
        <h1>Team</h1>
      </div>
      <ValidatorBar me={me} current="team" />
      {error && <ErrorNote text={error} className="mt-4 text-danger" />}
      {denied ? (
        me.user ? (
          <EmptyCard icon="lock" title="Admins only">
            An admin adds and removes validators. As a validator you see the queue, your own log lines and the partner list.
          </EmptyCard>
        ) : status === 403 ? (
          <EmptyCard icon="lock" title="Admins only">
            This list is for admins.
          </EmptyCard>
        ) : null
      ) : rows === null ? (
        <div className="mt-5">
          <SkeletonRows n={2} />
        </div>
      ) : (
        <>
          <p className="vf-lead">An admin also manages the partners and reads every log line. Removing someone ends their session at once; their decisions stay in the log.</p>
          {active.length === 1 && (
            <div className="mt-4 note">
              <Icon name="users" />
              <div>
                <b>Only you are on the team</b>
                Add a second admin, so the cabinet does not depend on one wallet.
              </div>
            </div>
          )}
          <div className="card vf-table vf-cards">
            <div className="vf-thead vf-t" aria-hidden="true">
              <span />
              <span>Name, team only</span>
              <span>Wallet</span>
              <span>Role</span>
              <span>Last action</span>
              <span />
            </div>
            {[...active, ...removed].map((m) => (
              <div key={m.id} className={`vf-row vf-t ${m.active ? "" : "opacity-60"}`}>
                <span className="avatar !border-0 !bg-[var(--rb-primary)] font-semibold text-[var(--rb-on-primary)]" aria-hidden="true">
                  {(m.name ?? "?").slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="vf-title">
                    {m.name ?? "unnamed"}
                    {m.id === me.user?.id ? <span className="vf-sub inline"> (you)</span> : null}
                  </div>
                  <div className="vf-sub vf-phone">
                    {shortWallet(m.wallet)}, {roleLabel(m.role).toLowerCase()}
                    {m.active ? "" : ", removed"}
                  </div>
                </div>
                <div className="vf-cell-wide font-mono text-[0.9375rem]" title={m.wallet}>
                  {shortWallet(m.wallet)}
                </div>
                <div className="vf-cell-wide">
                  <span className="inline-flex items-center gap-1.5">
                    <Icon name={m.role === "admin" ? "shield" : "eye"} />
                    {roleLabel(m.role)}
                    {m.active ? "" : ", removed"}
                  </span>
                </div>
                <div className="vf-cell-wide">{last[m.id] ? dateTime(last[m.id]) : "no action yet"}</div>
                {m.active ? (
                  <button className="textlink" onClick={() => openEdit(m)}>
                    Edit
                  </button>
                ) : (
                  <span />
                )}
              </div>
            ))}
          </div>

          <form
            className="card vf-form vf-form-team"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim().length < 2) return setError("Write a name of 2 to 80 characters.");
              if (!isAddress(wallet.trim())) return setError("Enter a full 0x wallet address.");
              void call("add", "/api/validators", "POST", { wallet: wallet.trim(), name: name.trim(), role }, { action: "validator_add", wallet: wallet.trim(), name: name.trim(), role }).then((ok) => ok && (setWallet(""), setName("")));
            }}
          >
            <label>
              <span className="field-label">Name, team only</span>
              <input className="field" placeholder="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              <span className="field-label">Wallet</span>
              <input className="field font-mono" placeholder="0x…" value={wallet} onChange={(e) => setWallet(e.target.value)} aria-invalid={wallet !== "" && !isAddress(wallet.trim())} />
            </label>
            <label>
              <span className="field-label">Role</span>
              <select className="field" value={role} onChange={(e) => setRole(e.target.value as "validator" | "admin")}>
                <option value="validator">Validator</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <button className="btn btn-primary" disabled={busy === "add"}>
              <Icon name="plus" />
              {busy === "add" ? "Adding…" : "Add validator"}
            </button>
          </form>

          <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.name ?? "Validator"}>
            {edit && (
              <div className="flex flex-col gap-4">
                <div>
                  <span className="field-label">Wallet, cannot be changed</span>
                  <div className="field flex items-center gap-2 !bg-[var(--rb-raised)] font-mono">
                    <Icon name="lock" />
                    <span className="break-all">{edit.wallet}</span>
                  </div>
                </div>
                <div>
                  <span className="field-label">Role</span>
                  <div className="seg" role="group" aria-label="Role">
                    <button type="button" aria-pressed={editRole === "validator"} onClick={() => setEditRole("validator")}>
                      Validator
                    </button>
                    <button type="button" aria-pressed={editRole === "admin"} onClick={() => setEditRole("admin")}>
                      Admin
                    </button>
                  </div>
                  <p className="hint">
                    <Icon name="users" />
                    <span>An admin also manages the team, the partners and the log.</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {confirmRemove ? (
                    <button
                      className="btn btn-danger"
                      disabled={!!busy}
                      onClick={async () => {
                        if (await call(`x${edit.id}`, `/api/validators/${edit.id}`, "PATCH", { remove: true }, { action: "validator_remove", userId: edit.id, wallet: edit.wallet })) setEdit(null);
                      }}
                    >
                      <Icon name="trash" />
                      Yes, remove {edit.name ?? "them"}
                    </button>
                  ) : (
                    <button className="btn btn-danger" onClick={() => setConfirmRemove(true)}>
                      <Icon name="trash" />
                      Remove from the team
                    </button>
                  )}
                  <button
                    className="btn btn-primary"
                    disabled={!!busy || editRole === edit.role}
                    onClick={async () => {
                      if (await call(`r${edit.id}`, `/api/validators/${edit.id}`, "PATCH", { role: editRole }, { action: "role_change", userId: edit.id, wallet: edit.wallet, role: editRole })) setEdit(null);
                    }}
                  >
                    Save
                  </button>
                </div>
                <p className="hint">
                  <Icon name="alert" />
                  <span>Removing ends their session at once. Their decisions stay in the log.</span>
                </p>
                <button className="textlink self-start" disabled={!!busy} onClick={() => void call(`s${edit.id}`, `/api/validators/${edit.id}`, "PATCH", { endSessions: true })}>
                  <Icon name="out" />
                  End their sessions on every device
                </button>
                {error && <p className="errtxt">{error}</p>}
              </div>
            )}
          </Sheet>
        </>
      )}
    </main>
  );
}
