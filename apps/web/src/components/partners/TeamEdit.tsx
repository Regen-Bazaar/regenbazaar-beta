"use client";

// The owner's way to add and remove people (step 10). Each change is signed with the owner's own wallet; the server
// builds the same text and compares. An owner is removed only by Regen Bazaar.
import { createContext, useContext, useState, type ReactNode } from "react";
import { isAddress } from "viem";
import type { Cabinet } from "../../lib/partner-cabinet";
import type { Member, MemberRole } from "../../lib/partner-members";
import { teamChangeText, type TeamChange } from "../../lib/partner-team-text";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { useSignAt } from "./useSignAt";

type Data = Cabinet & { wallet: string; role: MemberRole };

function useSendChange(data: Data, onDone: () => void, onClose: () => void) {
  const signAt = useSignAt();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (change: TeamChange) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const signer = await signAt(data.wallet, (got) => `Your wallet is ${got}. Switch it to the wallet you signed in with.`);
      const n = await fetch("/api/creator/nonce", { method: "POST" });
      if (!n.ok) throw new Error("Signing could not start. Nothing was saved.");
      const { nonce } = (await n.json()) as { nonce: string };
      const signature = await signer.sign(teamChangeText({ change, partner: data.partner.name, partnerId: data.partner.id, nonce }));
      const res = await fetch(`/api/partner/${data.partner.id}/team`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...change, nonce, signature }) });
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(out.error ?? "Our server did not answer. Nothing was saved.");
      onClose();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nothing was saved.");
    } finally {
      setBusy(false);
    }
  };
  return { send, busy, error, reset: () => setError("") };
}

function AddSheet({ open, data, onClose, onDone }: { open: boolean; data: Data; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [wallet, setWallet] = useState("");
  const [role, setRole] = useState<MemberRole>("member");
  const s = useSendChange(data, onDone, () => {
    setName("");
    setWallet("");
    onClose();
  });
  const [sentWallet, setSentWallet] = useState("");
  const here = wallet.trim().toLowerCase();
  const dup = !!s.error && /already uses this wallet|already on the team/.test(s.error) && here === sentWallet;
  const ok = name.trim().length >= 2 && isAddress(wallet.trim(), { strict: false }) && !dup;
  return (
    <Sheet open={open} onClose={onClose} title="Add a person">
      <div className="flex flex-col gap-3.5">
        <label>
          <span className="field-label">Name</span>
          <input className="field" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </label>
        <label>
          <span className="field-label">Wallet</span>
          <input className="field mono" value={wallet} aria-invalid={dup} onChange={(e) => (setWallet(e.target.value), s.reset())} placeholder="0x…" spellCheck={false} autoComplete="off" />
          {dup && (
            <span className="errtxt" role="alert">
              <Icon name="alert" />
              <span>{s.error}</span>
            </span>
          )}
          <span className="hint">
            <Icon name="wallet" />
            <span>The wallet they sign in with. With email sign-in, they find it in their wallet menu.</span>
          </span>
        </label>
        <div className="popt" role="radiogroup" aria-label="Role">
          {(["member", "owner"] as const).map((r) => (
            <button key={r} type="button" role="radio" aria-checked={role === r} className={`opt ${role === r ? "opt-on" : ""}`} onClick={() => setRole(r)}>
              <span className="icbox">
                <Icon name={r === "member" ? "user" : "shield"} />
              </span>
              <span>
                <b>{r === "member" ? "Member" : "Owner"}</b>
                <span className="label">{r === "member" ? "sees everything, answers about impacts" : "also changes the page, the team and the wallet, pauses or ends"}</span>
              </span>
              {role === r ? <Icon name="check" /> : <span />}
            </button>
          ))}
        </div>
        {s.error && !dup && (
          <p className="errtxt" role="alert">
            <Icon name="alert" />
            <span>{s.error}</span>
          </p>
        )}
        <button type="button" className="btn btn-primary btn-block" disabled={s.busy || !ok} onClick={() => (setSentWallet(here), void s.send({ action: "add", wallet: here, name: name.trim(), role }))}>
          <Icon name="sign" />
          {s.busy ? "Confirm in your wallet…" : "Sign and add"}
        </button>
      </div>
    </Sheet>
  );
}

function RemoveSheet({ member, data, onClose, onDone }: { member: Member | null; data: Data; onClose: () => void; onDone: () => void }) {
  const s = useSendChange(data, onDone, onClose);
  return (
    <Sheet open={!!member} onClose={onClose} title={member ? `Remove ${member.name}?` : ""}>
      {member && (
        <div className="flex flex-col gap-3.5">
          <ul className="card pc-facts">
            <li>
              <Icon name="lock" />
              This wallet can no longer open the cabinet
            </li>
            <li>
              <Icon name="check" />
              Impacts already confirmed by {member.name} stay confirmed
            </li>
          </ul>
          {s.error && (
            <p className="errtxt" role="alert">
              <Icon name="alert" />
              <span>{s.error}</span>
            </p>
          )}
          <button type="button" className="btn btn-danger btn-block" disabled={s.busy} onClick={() => void s.send({ action: "remove", wallet: member.wallet, name: member.name })}>
            <Icon name="sign" />
            {s.busy ? "Confirm in your wallet…" : "Sign and remove"}
          </button>
          <button type="button" className="textlink self-center" onClick={onClose}>
            Keep {member.name} in the team
          </button>
        </div>
      )}
    </Sheet>
  );
}

const MoveCtx = createContext<{ remove: (m: Member) => void } | null>(null);

/** The team tab's controller: owners add people and remove members; the rows ask it for their Remove button. */
export function TeamEdit({ data, onDone, children }: { data: Data; onDone: () => void; children: ReactNode }) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const state = data.partner.state;
  const owners = data.members.filter((m) => m.role === "owner").map((m) => m.name);
  const may = data.role === "owner" && state !== "ended" && state !== "waiting";
  return (
    <MoveCtx.Provider value={may ? { remove: setRemoving } : null}>
      {children}
      {may ? (
        <>
          <button type="button" className="btn btn-secondary btn-block" aria-haspopup="dialog" onClick={() => setAdding(true)}>
            <Icon name="plus" />
            Add a person
          </button>
          <p className="hint">
            <Icon name="users" />
            <span>A member sees everything here and answers about impacts. An owner also changes the page, the team and the wallet, and can pause or end the partnership.</span>
          </p>
          <p className="hint">
            <Icon name="lock" />
            <span>Only Regen Bazaar removes an owner, so a stolen wallet cannot shut the others out.</span>
          </p>
          <AddSheet open={adding} data={data} onClose={() => setAdding(false)} onDone={onDone} />
          <RemoveSheet member={removing} data={data} onClose={() => setRemoving(null)} onDone={onDone} />
        </>
      ) : (
        <p className="hint">
          <Icon name="users" />
          <span>{owners.length ? `You see everything here and answer about impacts. To change the team or the wallet, ask an owner: ${owners.join(" or ")}.` : "Regen Bazaar adds and removes people."}</span>
        </p>
      )}
    </MoveCtx.Provider>
  );
}

/** The Remove button of one row: only for an owner looking at a member. */
export function RemoveButton({ member }: { member: Member }) {
  const ctx = useContext(MoveCtx);
  if (!ctx || member.role !== "member") return null;
  return (
    <button type="button" className="btn btn-danger btn-sm" aria-haspopup="dialog" onClick={() => ctx.remove(member)}>
      Remove
    </button>
  );
}
