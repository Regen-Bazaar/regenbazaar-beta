"use client";

// Withdrawing a false claim (VAL-03): a validator asks with a reason, an admin withdraws or declines with a wallet
// signature. Sales stay paused while the request is open.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Emblem } from "../ui/Emblem";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { sharedHeaders, type useValidatorMe } from "../ValidatorBar";
import { useWalletSign } from "../useWalletSign";
import type { WithdrawListing, WithdrawView } from "../../lib/withdrawal-view";

type Me = ReturnType<typeof useValidatorMe>;

const MIN_REASON = 10;
const MAX_REASON = 2000;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const people = (n: number) => `${n} ${n === 1 ? "buyer" : "buyers"}`;
export const isTeamAdmin = (me: Me) => me.ready && (me.mode === "shared" || me.user?.role === "admin");
const askedByMe = (me: Me, r: WithdrawView["request"]) => !!r?.askedWallet && me.user?.wallet?.toLowerCase() === r.askedWallet;

function ImpactHead({ l, sub }: { l: WithdrawListing; sub: string }) {
  return (
    <div className="flex gap-3">
      <Emblem seed={l.submissionId} domain={l.domain} sdgs={l.sdgs} className="w-14 self-start" />
      <div className="min-w-0">
        <div className="vf-title">{l.title}</div>
        <div className="vf-sub">{sub}</div>
      </div>
    </div>
  );
}

function Fact({ icon, label, value }: { icon: IconName; label: string; value?: string }) {
  return (
    <div className="kv">
      <Icon name={icon} />
      <span>{label}</span>
      {value ? <span className="v">{value}</span> : <span />}
    </div>
  );
}

async function post(url: string, body: Record<string, unknown>): Promise<string | null> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...sharedHeaders() }, body: JSON.stringify(body) }).catch(() => null);
  if (!res) return "No connection. Nothing was sent.";
  if (res.ok) return null;
  const b = (await res.json().catch(() => ({}))) as { error?: string };
  return b.error ?? "That did not work. Try again.";
}

export function AskWithdrawSheet({ listing: l, open, onClose, onDone }: { listing: WithdrawListing; open: boolean; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function send() {
    if (reason.trim().length < MIN_REASON) return setError(`Say what is false, in at least ${MIN_REASON} characters.`);
    setBusy(true);
    setError("");
    const failed = await post("/api/withdrawals", { listingId: l.listingId, reason: reason.trim() });
    setBusy(false);
    if (failed) return setError(failed);
    setReason("");
    onClose();
    onDone();
  }

  return (
    <Sheet open={open} onClose={onClose} title="Ask to withdraw an impact">
      <ImpactHead l={l} sub={`Verified ${day(l.listedAt)}, ${l.sold} of ${l.maxEditions} editions bought`} />
      <div>
        <label className="field-label" htmlFor="withdraw-reason">
          What is false in the claim
        </label>
        <textarea
          id="withdraw-reason"
          className="field"
          rows={4}
          maxLength={MAX_REASON}
          value={reason}
          aria-invalid={!!error && reason.trim().length < MIN_REASON}
          onChange={(e) => (setReason(e.target.value), setError(""))}
        />
        {error && (
          <p className="errtxt" role="alert">
            <Icon name="alert" />
            {error}
          </p>
        )}
        <p className="hint">The impact creator reads it. If the impact is withdrawn, everyone does.</p>
      </div>
      <div className="card px-4">
        <Fact icon="users" label="An admin decides; you cannot decide your own request" />
        <Fact icon="pause" label={l.onSale ? "Sales stop now and stay stopped until an admin decides" : "It is not on sale now, and a request does not change that"} />
        <Fact icon="store" label="If withdrawn, the mark goes on the chain" />
        <Fact icon="grid" label="Bought editions stay in wallets, marked, with this reason" />
        <Fact icon="trophy" label="They cannot be retired or resold here, their points go to zero, no refund" />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary flex-1" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn btn-danger flex-1" onClick={() => void send()} disabled={busy}>
          {busy ? "Sending…" : "Send to an admin"}
        </button>
      </div>
    </Sheet>
  );
}

export function DecideWithdrawSheet({
  view,
  me,
  onClose,
  onDone,
  onFail,
  reviewLink = false,
}: {
  view: WithdrawView | null;
  me: Me;
  onClose: () => void;
  onDone: (outcome: "approve" | "reject", listing: WithdrawListing) => void;
  /** The server refused or could not finish: what is on screen may be out of date. */
  onFail: (error: string) => void;
  reviewLink?: boolean;
}) {
  const { signAction } = useWalletSign(me.user?.wallet);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "approve" | "reject">("");
  // A wallet that asks inside the page (email sign-in) would sit under an open dialog: the sheet steps aside while
  // the signature is asked, and comes back with the result.
  const [signing, setSigning] = useState(false);
  const signingRef = useRef(false);
  // Set once another request has taken this sheet's place: a late answer must not close that one.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const l = view?.listing;
  const r = view?.request;
  const own = askedByMe(me, r ?? null);
  const admin = isTeamAdmin(me);
  const resumes = !!l?.pausedByRequestAt && !l.pausedByCreator;
  const started = r?.status === "approving";

  function close() {
    if (signingRef.current) return; // the dialog closed itself to make room for the wallet
    setNote("");
    setError("");
    onClose();
  }

  async function decide(decision: "approve" | "reject") {
    if (!r || !l) return;
    setBusy(decision);
    setError("");
    let signed: Awaited<ReturnType<typeof signAction>> | undefined;
    if (me.mode === "personal") {
      signingRef.current = true;
      setSigning(true);
      try {
        signed = await signAction({ action: `withdraw_${decision}`, requestId: r.id });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Not signed. Nothing was changed.");
        setBusy("");
        return;
      } finally {
        setSigning(false);
        // The dialog's close event is delivered later; the flag drops after it.
        setTimeout(() => (signingRef.current = false), 0);
      }
    }
    const failed = await post(`/api/withdrawals/${r.id}`, { decision, note: note.trim() || undefined, signed });
    setBusy("");
    if (failed) {
      setError(failed);
      return onFail(failed);
    }
    setNote("");
    if (!gone.current) onClose();
    onDone(decision, l);
  }

  const sales = !l ? "" : l.pausedByCreator ? "stopped by the impact creator" : l.pausedByRequestAt ? `paused since ${day(l.pausedByRequestAt)}` : l.onSale ? "on sale" : "not on sale";
  return (
    <Sheet open={!!view?.request && !signing} onClose={close} title="Withdrawal request">
      {l && r && (
        <>
          <ImpactHead l={l} sub={`Asked by ${r.askedBy}, ${day(r.askedAt)}`} />
          <div>
            <p className="vf-quote">{r.reason}</p>
            <p className="hint">This reason is shown publicly if the impact is withdrawn.</p>
          </div>
          <div className="card px-4">
            <Fact icon="pause" label="Sales" value={sales} />
            <Fact icon="grid" label="Editions bought" value={l.sold ? `${l.sold}, by ${people(l.buyers)}` : "none"} />
            <Fact icon="wallet" label="Paid to the impact creator" value={l.paid.length ? `${l.paid.map((p) => `${p.amount} ${p.symbol}`).join(", ")}, no refund` : "nothing"} />
            <Fact icon="trophy" label="Points that go to zero" value={l.buyers ? `impact creator and ${people(l.buyers)}` : "impact creator only"} />
          </div>
          {started && (
            <div className="note">
              <Icon name="alert" />
              <div>
                <b>The withdrawal is not finished</b>
                It was started and stopped part way. It can only be finished now.
              </div>
            </div>
          )}
          {admin && !own ? (
            <>
              <div>
                <label className="field-label" htmlFor="withdraw-note">
                  Note for the team log (optional)
                </label>
                <textarea id="withdraw-note" className="field" rows={2} maxLength={MAX_REASON} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
              <p className="hint !mt-0 flex gap-2">
                <Icon name="alert" />
                <span>Withdrawing cannot be undone from this app: the mark goes on the chain. Your wallet signs either decision.</span>
              </p>
              {error && (
                <p className="errtxt" role="alert">
                  <Icon name="alert" />
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {!started && (
                  <button type="button" className="btn btn-secondary flex-1" onClick={() => void decide("reject")} disabled={busy !== ""}>
                    {busy === "reject" ? "Declining…" : resumes ? "Decline and resume sales" : "Decline the request"}
                  </button>
                )}
                <button type="button" className="btn btn-danger flex-1" onClick={() => void decide("approve")} disabled={busy !== ""}>
                  {busy === "approve" ? "Writing to the chain…" : started ? "Finish the withdrawal" : "Withdraw for good"}
                </button>
              </div>
            </>
          ) : (
            <p className="hint !mt-0">{own && admin ? "You asked for this, so another admin decides." : "An admin decides."}</p>
          )}
          {reviewLink && (
            <Link href={`/verify/${l.submissionId}`} className="textlink self-start">
              <Icon name="list" />
              Open the review
            </Link>
          )}
        </>
      )}
    </Sheet>
  );
}

/** The request or the withdrawal on one impact, shown above its review. */
export function WithdrawStatus({ view, me, onChanged }: { view: WithdrawView; me: Me; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [declined, setDeclined] = useState(false);
  const { listing: l, request: r } = view;
  if (l.withdrawnAt) {
    return (
      <div className="note note-bad mt-4">
        <Icon name="x" />
        <div>
          <b>Withdrawn, {day(l.withdrawnAt)}</b>
          Public reason: {l.withdrawnReason}
        </div>
      </div>
    );
  }
  if (!r) {
    if (!declined) return null;
    return (
      <div className="note note-ok mt-4" role="status">
        <Icon name="check" />
        <div>
          <b>Request declined</b>
          {l.onSale ? "The impact stays listed and is on sale again." : "The impact stays listed."}
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="note mt-4">
        <Icon name="pause" />
        <div>
          <b>{r.status === "approving" ? "Withdrawal not finished" : l.pausedByRequestAt ? "Sales paused: under review" : "Withdrawal asked"}</b>
          Asked by {r.askedBy}, {day(r.askedAt)}: {r.reason}
          <div className="mt-2">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
              {isTeamAdmin(me) && !askedByMe(me, r) ? "Decide" : "See the request"}
            </button>
          </div>
        </div>
      </div>
      <DecideWithdrawSheet view={open ? view : null} me={me} onClose={() => setOpen(false)} onDone={(d) => (setDeclined(d === "reject"), onChanged())} onFail={onChanged} />
    </>
  );
}

/** "Ask to withdraw" on a listed impact with no open request. */
export function WithdrawAsk({ view, onChanged }: { view: WithdrawView; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const { listing: l, request: r } = view;
  if (r || l.withdrawnAt) return null;
  if (!l.supported) return <p className="hint !mt-0">Withdrawing a false claim is not available on {l.network ?? "this network"} yet.</p>;
  return (
    <div className="card flex flex-wrap items-center gap-3 p-4">
      <span className="icbox" aria-hidden="true">
        <Icon name="alert" />
      </span>
      {/* The basis keeps the text readable: on a phone the button moves to its own line. */}
      <div className="min-w-0 flex-[1_1_12rem]">
        <div className="vf-title">Something in the claim is false?</div>
        <div className="vf-sub">Ask an admin to withdraw the impact. Sales pause until they decide.</div>
      </div>
      <button type="button" className="btn btn-secondary btn-sm grow sm:grow-0" onClick={() => setOpen(true)}>
        Ask to withdraw
      </button>
      <AskWithdrawSheet listing={l} open={open} onClose={() => setOpen(false)} onDone={onChanged} />
    </div>
  );
}
