"use client";

// The payout wallet in the cabinet (step 9): what is waiting, what was replaced, the owner's way to change it, and the
// owner's choice to ask Regen Bazaar to stop the sales of impacts that pay a lost wallet. Everything is signed with the
// owner's own wallet; the new wallet proves control the same way as at acceptance. The server builds the same texts.
import { useEffect, useMemo, useState } from "react";
import { useAccount } from "wagmi";
import { createSiweMessage } from "viem/siwe";
import { getAddress, isAddress } from "viem";
import type { Cabinet } from "../../lib/partner-cabinet";
import type { MemberRole } from "../../lib/partner-members";
import { walletStatement } from "../../lib/partner-terms";
import { stopAskText, walletChangeStatement, NETWORK_ALL } from "../../lib/partner-wallet-text";
import { NONCE_TTL_MS } from "../../lib/validator-constants";
import { FeedbackButton } from "../feedback/FeedbackButton";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { useSignAt } from "./useSignAt";

type Data = Cabinet & { wallet: string; role: MemberRole };
type Kind = "same" | "other" | "safe";
const short = (w: string) => {
  const a = isAddress(w, { strict: false }) ? getAddress(w) : w;
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
};
// Local time, as in the mock-ups: "7 Dec 2026, 14:20".
const stamp = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const dayOnly = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const impactsWord = (n: number) => `${n} ${n === 1 ? "impact" : "impacts"}`;
const pctText = (bps: number) => `${bps / 100}%`;

function Pair({ from, to }: { from: string; to: string | null }) {
  return (
    <div className="pair">
      <div>
        <span className="label">Now</span>
        <b className="mono">{short(from)}</b>
      </div>
      <Icon name="chev" />
      <div>
        <span className="label">New</span>
        <b className="mono">{to ? short(to) : "…"}</b>
      </div>
    </div>
  );
}

async function post(id: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/partner/${id}/wallet`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(out.error ?? "Our server did not answer. Nothing was saved.");
}

function useSiwe() {
  const { chainId } = useAccount();
  const signAt = useSignAt();
  return async (statement: string, expected: string, wrong: (got: string) => string) => {
    const signer = await signAt(expected, wrong);
    const n = await fetch("/api/creator/nonce", { method: "POST" });
    if (!n.ok) throw new Error("Signing could not start. Nothing was saved.");
    const { nonce } = (await n.json()) as { nonce: string };
    const now = new Date();
    const message = createSiweMessage({ address: signer.account, chainId: chainId ?? 421614, domain: window.location.host, nonce, uri: window.location.origin, version: "1", statement, issuedAt: now, expirationTime: new Date(now.getTime() + NONCE_TTL_MS) });
    return { message, signature: await signer.sign(message) };
  };
}

const CHOICES: [Kind, IconName, string, (me: string) => string][] = [
  ["same", "user", "This wallet", (me) => `${short(me)}, the one you signed in with`],
  ["other", "wallet", "Another wallet", () => "it signs once, to show it is yours"],
  ["safe", "users", "A shared wallet (Safe)", () => "several people approve each payment"],
];

function Steps3({ signed, confirmed, startsAt }: { signed: { name: string; at: string } | null; confirmed: string | null; startsAt?: string }) {
  return (
    <ol className="tl">
      <li>
        <span className={`tl-dot ${signed ? "tl-done" : "tl-now"}`}>
          <Icon name={signed ? "check" : "sign"} />
        </span>
        <span>
          <b>{signed ? `${signed.name} signed` : "You sign now"}</b>
          {signed && <span className="label">{stamp(signed.at)}</span>}
        </span>
      </li>
      <li>
        <span className={`tl-dot ${confirmed ? "tl-done" : signed ? "tl-now" : ""}`}>
          <Icon name={confirmed ? "check" : "users"} />
        </span>
        <span>
          <b>{confirmed ? "Regen Bazaar confirmed" : "Regen Bazaar confirms"}</b>
          {signed && <span className="label">{confirmed ? stamp(confirmed) : "not yet"}</span>}
        </span>
      </li>
      <li>
        <span className={`tl-dot ${confirmed ? "tl-now" : ""}`}>
          <Icon name="clock" />
        </span>
        <span>
          <b>{startsAt ? `The change starts ${stamp(startsAt)}` : "The change starts 48 hours after you sign"}</b>
          {!signed && <span className="label">Until then you can cancel it</span>}
        </span>
      </li>
    </ol>
  );
}

function ChangeSheet({ open, data, onClose, onDone }: { open: boolean; data: Data; onClose: () => void; onDone: () => void }) {
  const siwe = useSiwe();
  const [kind, setKind] = useState<Kind | null>(null);
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const me = data.wallet.toLowerCase();
  const typed = address.trim().toLowerCase();
  const target = kind === "same" ? me : kind ? typed : "";
  const valid = isAddress(target, { strict: false });
  const from = data.payout.current;
  const same = valid && target === from.toLowerCase();
  const paying = data.payout.keeping;
  const reason = !kind ? "Choose where your share goes." : !valid ? "Enter a full wallet address." : same ? "This is the wallet in use now. Choose another." : "";

  async function send() {
    if (busy || !kind || !valid || same) return;
    setBusy(true);
    setError("");
    try {
      const signed = await siwe(walletChangeStatement({ partnerId: data.partner.id, from, to: target, network: NETWORK_ALL }), me, (got) => `The wallet in use is ${got}. Switch to ${short(me)}, the one you signed in with.`);
      const walletProof = kind === "other" ? await siwe(walletStatement(data.partner.id), target, (got) => `The wallet in use is ${got}. Switch to ${short(target)} in your wallet app and sign again.`) : undefined;
      await post(data.partner.id, { action: "request", walletKind: kind, payoutAddress: target, signed, walletProof });
      onClose();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nothing was saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Change the payout wallet">
      <div className="flex flex-col gap-3.5">
        <Pair from={from} to={valid ? target : null} />
        <div className="popt" role="radiogroup" aria-label="New payout wallet">
          {CHOICES.map(([k, icon, title, sub]) => (
            <div key={k}>
              <button type="button" role="radio" aria-checked={kind === k} className={`opt ${kind === k ? "opt-on" : ""}`} onClick={() => (setKind(k), setError(""))}>
                <span className="icbox">
                  <Icon name={icon} />
                </span>
                <span>
                  <b>{title}</b>
                  <span className="label">{sub(me)}</span>
                </span>
                {kind === k ? <Icon name="check" /> : <span />}
              </button>
              {kind === k && k !== "same" && (
                <label className="block py-2">
                  <span className="field-label">{k === "safe" ? "Safe address" : "Its address"}</span>
                  <textarea className="field mono resize-none" rows={2} value={address} onChange={(e) => setAddress(e.target.value.replace(/\s+/g, ""))} placeholder="0x…" spellCheck={false} autoComplete="off" />
                  {k === "other" && <span className="hint"><Icon name="check" /><span>It signs once, to show it is yours, when you press the button.</span></span>}
                </label>
              )}
            </div>
          ))}
        </div>
        <div className="note">
          <Icon name="alert" />
          <div>
            <b>{paying > 0 ? `${impactsWord(paying)} go on paying ${short(from)}` : "Impacts verified after the change pay the new wallet"}</b>
            The old wallet is written into them for good. The new one gets your share of impacts verified after the change.
          </div>
        </div>
        <Steps3 signed={null} confirmed={null} />
        {(error || reason) && (
          <p className={error ? "errtxt" : "hint"} role={error ? "alert" : undefined}>
            <Icon name={error ? "alert" : "lock"} />
            <span>{error || reason}</span>
          </p>
        )}
        <button type="button" className="btn btn-primary btn-block" disabled={busy || !!reason} onClick={() => void send()}>
          <Icon name="sign" />
          {busy ? "Confirm in your wallet…" : "Sign the change"}
        </button>
      </div>
    </Sheet>
  );
}

/** The old wallet is lost: first the choice (leaving the impacts on sale is the default), then the signature. */
function LostSheet({ open, data, lost, onClose, onDone }: { open: boolean; data: Data; lost: { address: string; impacts: number } | null; onClose: () => void; onDone: () => void }) {
  const signAt = useSignAt();
  const [stop, setStop] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState("");
  const impacts = lost?.impacts ?? 0;
  const close = () => {
    setStop(false);
    setStep(1);
    setError("");
    setNonce("");
    onClose();
  };
  async function toSign() {
    setError("");
    const n = await fetch("/api/creator/nonce", { method: "POST" });
    if (!n.ok) return void setError("Signing could not start. Nothing was saved.");
    setNonce(((await n.json()) as { nonce: string }).nonce);
    setStep(2);
  }
  const text = lost && nonce ? stopAskText({ partner: data.partner.name, partnerId: data.partner.id, wallet: lost.address, impacts, nonce }) : "";
  async function send() {
    if (!lost || !text) return;
    setBusy(true);
    setError("");
    try {
      const signer = await signAt(data.wallet, (got) => `Your wallet is ${got}. Switch it to the wallet you signed in with.`);
      const signature = await signer.sign(text);
      await post(data.partner.id, { action: "stop_ask", lostWallet: lost.address, nonce, signature });
      close();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nothing was saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={open && !!lost} onClose={close} title={step === 1 ? "The old wallet is lost: your choice" : "The old wallet is lost: asking to stop sales"}>
      {lost && (
        <div className="flex flex-col gap-3.5">
          {step === 1 ? (
            <>
              <div className="popt" role="radiogroup" aria-label="What happens to the impacts">
                <button type="button" role="radio" aria-checked={!stop} className={`opt ${!stop ? "opt-on" : ""}`} onClick={() => setStop(false)}>
                  <span className="icbox">
                    <Icon name="store" />
                  </span>
                  <span>
                    <b>Leave the {impactsWord(impacts)} on sale</b>
                    <span className="label">impact creators go on earning; your {pctText(data.partner.feeBps)} goes to the lost wallet</span>
                  </span>
                  {!stop ? <Icon name="check" /> : <span />}
                </button>
                <button type="button" role="radio" aria-checked={stop} className={`opt ${stop ? "opt-on" : ""}`} onClick={() => setStop(true)}>
                  <span className="icbox">
                    <Icon name="alert" />
                  </span>
                  <span>
                    <b>Ask to stop their sales</b>
                    <span className="label">their impact creators stop earning until it is solved</span>
                  </span>
                  {stop ? <Icon name="check" /> : <span />}
                </button>
              </div>
              {error && (
                <p className="errtxt" role="alert">
                  <Icon name="alert" />
                  <span>{error}</span>
                </p>
              )}
              {stop ? (
                <button type="button" className="btn btn-danger btn-block" onClick={() => void toSign()}>
                  <Icon name="alert" />
                  Ask to stop their sales
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-block" onClick={close}>
                  Leave them on sale
                </button>
              )}
            </>
          ) : (
            <>
              <div className="steps2">
                <span>
                  <Icon name="check" /> 1. Your choice <span className="label">stop their sales</span>
                </span>
                <span className="on">
                  <Icon name="sign" /> 2. Sign <span className="label">no fee</span>
                </span>
              </div>
              <span className="label">The message you sign</span>
              <p className="pc-quote not-italic">
                {text.split("\n")[0].split(lost.address.toLowerCase())[0]}
                <span className="mono nowrap text-label">{lost.address.toLowerCase()}</span>
                {text.split("\n")[0].split(lost.address.toLowerCase())[1]}
              </p>
              {error && (
                <p className="errtxt" role="alert">
                  <Icon name="alert" />
                  <span>{error}</span>
                </p>
              )}
              <button type="button" className="btn btn-danger btn-block" disabled={busy} onClick={() => void send()}>
                <Icon name="sign" />
                {busy ? "Confirm in your wallet…" : "Sign and ask"}
              </button>
              <p className="hint !mt-0">
                <Icon name="clock" />
                <span>They stay on sale until Regen Bazaar decides.</span>
              </p>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

/** Under the payout wallet: a change that waits, the last answer, the wallets it replaced, and the owner's moves. */
export function WalletPanel({ data, onDone }: { data: Data; onDone: () => void }) {
  const [change, setChange] = useState(false);
  const [lost, setLost] = useState<{ address: string; impacts: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const w = data.payout;
  const owner = data.role === "owner";
  const open = w.pending[0];
  const mayAsk = (data.partner.state === "active" || data.partner.state === "closed") && !open;
  const changed = w.history.length > 0;
  const lostable = w.history.find((h) => h.impacts > 0);
  const seenKey = w.closed?.status === "cancelled" ? `rb_wallet_cancel_seen:${data.partner.id}:${w.closed.at}` : "";
  // The cancel notice shows once per browser: the first visit after it, then it goes.
  const firstLook = useMemo(() => {
    if (!seenKey) return false;
    try {
      return window.localStorage.getItem(seenKey) === null;
    } catch {
      return true;
    }
  }, [seenKey]);
  useEffect(() => {
    if (!seenKey) return;
    try {
      window.localStorage.setItem(seenKey, "1");
    } catch {}
  }, [seenKey]);
  const recent = () => firstLook;

  async function cancel(id: string) {
    setBusy(true);
    setError("");
    try {
      await post(data.partner.id, { action: "cancel", requestId: id });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nothing was saved.");
    } finally {
      setBusy(false);
    }
  }
  const swap = (label: string) => (
    <button type="button" className="btn btn-secondary btn-block" aria-haspopup="dialog" onClick={() => setChange(true)}>
      <Icon name="refresh" />
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-3 pt-3">
      {open && (
        <>
          <Pair from={w.current} to={open.address} />
          <Steps3 signed={{ name: open.askedBy, at: open.askedAt }} confirmed={open.confirmedAt} startsAt={open.startsAt} />
          {error && <p className="errtxt">{error}</p>}
          {owner && (
            <button type="button" className="btn btn-secondary btn-block" disabled={busy} onClick={() => void cancel(open.id)}>
              <Icon name="x" />
              Cancel the change
            </button>
          )}
          <FeedbackButton label="It was not you? Write to Regen Bazaar" className="textlink self-start" about={data.partner.name} />
        </>
      )}
      {!open && w.closed?.status === "declined" && (
        <>
          <div className="note note-bad">
            <Icon name="x" />
            <div>
              <b>The wallet was not changed</b>
              {w.closed.reason && <span className="pc-quote block">“{w.closed.reason}”</span>}
              Your share goes on to {short(w.current)}.
            </div>
          </div>
          {owner && mayAsk && swap("Ask again")}
        </>
      )}
      {!open && w.closed?.status === "cancelled" && recent() && (
        <>
          <div className="note">
            <Icon name="undo" />
            <div>
              <b>{w.closed.by ?? "An owner"} cancelled the change</b>
              {stamp(w.closed.at)}. Your share goes on to {short(w.current)}.
            </div>
          </div>
          {owner && mayAsk && swap("Change the wallet")}
        </>
      )}
      {w.stopAsk && (
        <p className="hint">
          <Icon name="alert" />
          <span>
            {w.stopAsk.by} asked Regen Bazaar on {dayOnly(w.stopAsk.at)} to stop the sales of the impacts that pay the old wallet. They stay on sale until it decides.
          </span>
        </p>
      )}
      {changed && (
        <ul className="grid gap-3">
          {w.history.map((h, i) => (
            <li key={i} className="walletbox">
              <span className="icbox">
                <Icon name="clock" />
              </span>
              <div>
                <b className="mono nowrap">{short(h.address)}</b>
                <span className="label">
                  Until {dayOnly(h.to)}. {impactsWord(h.impacts)} go on paying it
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {changed && owner && lostable && !w.stopAsk && mayAsk && (
        <button type="button" className="textlink self-start" aria-haspopup="dialog" onClick={() => setLost({ address: lostable.address, impacts: lostable.impacts })}>
          <Icon name="alert" />
          You cannot use the old wallet?
        </button>
      )}
      {owner && mayAsk && !w.closed && swap("Change the wallet")}
      {owner && mayAsk && w.closed && w.closed.status === "cancelled" && !recent() && swap("Change the wallet")}
      <ChangeSheet open={change} data={data} onClose={() => setChange(false)} onDone={onDone} />
      <LostSheet open={!!lost} data={data} lost={lost} onClose={() => setLost(null)} onDone={onDone} />
    </div>
  );
}
