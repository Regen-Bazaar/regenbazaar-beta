"use client";

// The owner's way to pause new impacts or ask for the end (step 8), the note about an open ask, and what a member sees
// instead. Both asks are signed with the owner's own wallet; the server builds the same text and compares.
import { useState } from "react";
import type { Cabinet } from "../../lib/partner-cabinet";
import type { MemberRole } from "../../lib/partner-members";
import { ownerMoveText, STATE_REASON_MAX, type OwnerMove } from "../../lib/partner-state-text";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { useSignAt } from "./useSignAt";

type Data = Cabinet & { wallet: string; role: MemberRole };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const impactsWord = (n: number) => `${n} ${n === 1 ? "impact" : "impacts"}`;

async function post(id: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/partner/${id}/state`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(out.error ?? "Our server did not answer. Nothing was saved.");
}

function MoveSheet({ move, data, onClose, onDone }: { move: OwnerMove | null; data: Data; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const signAt = useSignAt();
  const waiting = data.claims.filter((c) => c.state === "ask").length;
  const why = reason.replace(/\s+/g, " ").trim();
  const close = () => {
    setReason("");
    setError("");
    onClose();
  };

  async function send() {
    if (!move || busy) return;
    setBusy(true);
    setError("");
    try {
      const signer = await signAt(data.wallet, (got) => `Your wallet is ${got}. Switch it to the wallet you signed in with.`);
      const n = await fetch("/api/creator/nonce", { method: "POST" });
      if (!n.ok) throw new Error("Signing could not start. Nothing was saved.");
      const { nonce } = (await n.json()) as { nonce: string };
      const text = ownerMoveText({ move, partner: data.partner.name, partnerId: data.partner.id, reason: move === "end" ? why : "", nonce });
      const signature = await signer.sign(text);
      await post(data.partner.id, { action: move, reason: move === "end" ? why : "", nonce, signature });
      close();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nothing was saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={!!move} onClose={close} title={move === "end" ? "End the partnership?" : "Pause new impacts?"}>
      <div className="flex flex-col gap-3.5">
        {move === "pause" ? (
          <ul className="card pc-facts">
            <li>
              <Icon name="users" />
              Impact creators can no longer pick you
            </li>
            <li>
              <Icon name="store" />
              {impactsWord(data.onSale)} on sale go on selling and paying you
            </li>
            {waiting > 0 && (
              <li>
                <Icon name="alert" />
                {impactsWord(waiting)} wait for your answer. Answer them first, or they go on without a partner. An answered one joins you only if new impacts are open again when a validator verifies it
              </li>
            )}
          </ul>
        ) : (
          <>
            <ul className="card pc-facts">
              <li>
                <Icon name="store" />
                {impactsWord(data.onSale)} on sale go on selling and paying you
              </li>
              <li>
                <Icon name="eye" />
                Your public page stays, marked as a former partner
              </li>
              <li>
                <Icon name="lock" />
                This cannot be undone once Regen Bazaar confirms it
              </li>
            </ul>
            <label>
              <span className="field-label">Why, if you want to say</span>
              <textarea className="field" rows={3} maxLength={STATE_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          </>
        )}
        {error && (
          <p className="errtxt" role="alert">
            <Icon name="alert" />
            <span>{error}</span>
          </p>
        )}
        <button type="button" className={`btn btn-block ${move === "end" ? "btn-danger" : "btn-primary"}`} disabled={busy || (move === "end" && why.length > 0 && why.length < 5)} onClick={() => void send()}>
          <Icon name="sign" />
          {busy ? "Confirm in your wallet…" : move === "end" ? "Sign and ask to end" : "Sign and pause new impacts"}
        </button>
        {move === "end" ? (
          <p className="hint !mt-0">
            <Icon name="clock" />
            <span>Regen Bazaar closes it, usually in 2 days. Until then you can take the ask back.</span>
          </p>
        ) : (
          <button type="button" className="textlink self-center" onClick={close}>
            Go on as now
          </button>
        )}
      </div>
    </Sheet>
  );
}

/** The links at the foot of the overview: owners pause and end, members read who may. */
export function OwnerMoves({ data, onDone }: { data: Data; onDone: () => void }) {
  const [move, setMove] = useState<OwnerMove | null>(null);
  const state = data.partner.state;
  const mayPause = state === "active" && !data.partner.endAsk;
  const mayEnd = (state === "active" || state === "closed") && !data.partner.endAsk;
  if (data.role !== "owner") {
    const owners = data.members.filter((m) => m.role === "owner").map((m) => m.name);
    return owners.length > 0 && (state === "active" || state === "closed") ? (
      <p className="hint">
        <Icon name="users" />
        <span>Pausing or ending the partnership is for owners: {owners.join(" or ")}.</span>
      </p>
    ) : null;
  }
  if (!mayPause && !mayEnd) return null;
  return (
    <>
      <div className="pc-links">
        {mayPause && (
          <button type="button" className="textlink pc-start" aria-haspopup="dialog" onClick={() => setMove("pause")}>
            <Icon name="pause" />
            Pause new impacts
          </button>
        )}
        {mayEnd && (
          <button type="button" className="textlink pc-start" aria-haspopup="dialog" onClick={() => setMove("end")}>
            <Icon name="x" />
            End the partnership
          </button>
        )}
      </div>
      <MoveSheet move={move} data={data} onClose={() => setMove(null)} onDone={onDone} />
    </>
  );
}

/** "You asked to end": shown while an ask is open; an owner can take it back. */
export function EndAskNote({ data, onDone }: { data: Data; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ask = data.partner.endAsk;
  if (!ask) return null;
  const mine = ask.byWallet === data.wallet;
  return (
    <div className="note">
      <Icon name="clock" />
      <div>
        <b>{mine ? "You asked to end the partnership" : `${ask.by} asked to end the partnership`}</b>
        On {day(ask.at)}. Regen Bazaar closes it, usually in 2 days. What is on sale goes on selling and paying you.
        {error && <span className="errtxt block">{error}</span>}
        {data.role === "owner" && (
          <div className="mt-3">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await post(data.partner.id, { action: "cancel_end" });
                  onDone();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Nothing was saved.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Take it back
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
