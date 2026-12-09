"use client";

// The payout wallet in the cabinet (step 9): what is waiting, what was replaced, the owner's way to change it, and the
// owner's choice to ask Regen Bazaar to stop the sales of impacts that pay a lost wallet. Everything is signed with the
// owner's own wallet; the new wallet proves control the same way as at acceptance. The server builds the same texts.
import { useState } from "react";
import { useAccount } from "wagmi";
import { createSiweMessage } from "viem/siwe";
import { getAddress, isAddress } from "viem";
import type { Cabinet } from "../../lib/partner-cabinet";
import type { MemberRole } from "../../lib/partner-members";
import { walletStatement } from "../../lib/partner-terms";
import { stopAskText, walletChangeStatement, NETWORK_ALL } from "../../lib/partner-wallet-text";
import { NONCE_TTL_MS } from "../../lib/validator-constants";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { useSignAt } from "./useSignAt";

type Data = Cabinet & { wallet: string; role: MemberRole };
type Kind = "same" | "other" | "safe";
const short = (w: string) => {
  const a = isAddress(w, { strict: false }) ? getAddress(w) : w;
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
};
const stamp = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
const impactsWord = (n: number) => `${n} ${n === 1 ? "impact" : "impacts"}`;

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

function ChangeSheet({ open, data, onClose, onDone }: { open: boolean; data: Data; onClose: () => void; onDone: () => void }) {
  const siwe = useSiwe();
  const [kind, setKind] = useState<Kind>("same");
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const me = data.wallet.toLowerCase();
  const typed = address.trim().toLowerCase();
  const target = kind === "same" ? me : typed;
  const valid = isAddress(target, { strict: false });
  const paying = data.payout.keeping;
  const from = data.payout.current;

  async function send() {
    if (busy || !valid) return;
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

  const choices: [Kind, string, string][] = [
    ["same", "This wallet", `${short(me)}, the one you signed in with`],
    ["other", "Another wallet", "it signs once, to show it is yours"],
    ["safe", "A shared wallet (Safe)", "several people approve each payment"],
  ];
  return (
    <Sheet open={open} onClose={onClose} title="Change the payout wallet">
      <div className="flex flex-col gap-3.5">
        <div className="card pc-pad">
          <span className="label">Now</span> <b className="mono">{short(from)}</b>
          {valid && (
            <>
              <br />
              <span className="label">New</span> <b className="mono">{short(target)}</b>
            </>
          )}
        </div>
        {choices.map(([k, title, hint]) => (
          <label key={k} className="card pc-pad flex items-start gap-3">
            <input type="radio" name="walletkind" checked={kind === k} onChange={() => setKind(k)} />
            <span>
              <b>{title}</b>
              <br />
              <span className="label">{hint}</span>
            </span>
          </label>
        ))}
        {kind !== "same" && (
          <label>
            <span className="field-label">{kind === "safe" ? "Safe address" : "Its address"}</span>
            <input className="field mono" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" />
          </label>
        )}
        <ul className="card pc-facts">
          <li>
            <Icon name="alert" />
            {paying > 0 ? `${impactsWord(paying)} go on paying ${short(from)}. ` : ""}The old wallet is written into them for good. The new one gets your share of impacts verified after the change.
          </li>
          <li>
            <Icon name="calendar" />
            The change starts 48 hours after you sign, and only after Regen Bazaar confirms. Until then you can cancel it.
          </li>
        </ul>
        {error && (
          <p className="errtxt" role="alert">
            <Icon name="alert" />
            <span>{error}</span>
          </p>
        )}
        <button type="button" className="btn btn-primary btn-block" disabled={busy || !valid} onClick={() => void send()}>
          <Icon name="sign" />
          {busy ? "Confirm in your wallet…" : "Sign the change"}
        </button>
      </div>
    </Sheet>
  );
}

function StopSheet({ open, data, onClose, onDone }: { open: boolean; data: Data; onClose: () => void; onDone: () => void }) {
  const signAt = useSignAt();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const impacts = data.payout.keeping;
  async function send() {
    setBusy(true);
    setError("");
    try {
      const signer = await signAt(data.wallet, (got) => `Your wallet is ${got}. Switch it to the wallet you signed in with.`);
      const n = await fetch("/api/creator/nonce", { method: "POST" });
      if (!n.ok) throw new Error("Signing could not start. Nothing was saved.");
      const { nonce } = (await n.json()) as { nonce: string };
      const signature = await signer.sign(stopAskText({ partner: data.partner.name, partnerId: data.partner.id, wallet: data.payout.current, impacts, nonce }));
      await post(data.partner.id, { action: "stop_ask", nonce, signature });
      onClose();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nothing was saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title="The old wallet is lost">
      <div className="flex flex-col gap-3.5">
        <p>
          {data.partner.name} asks Regen Bazaar to stop the sales of {impactsWord(impacts)} that pay {short(data.payout.current)}. Their creators stop earning until it is solved. They stay on sale until Regen Bazaar decides.
        </p>
        {error && (
          <p className="errtxt" role="alert">
            <Icon name="alert" />
            <span>{error}</span>
          </p>
        )}
        <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void send()}>
          <Icon name="sign" />
          {busy ? "Confirm in your wallet…" : "Sign and ask"}
        </button>
        <button type="button" className="textlink self-center" onClick={onClose}>
          Leave them on sale
        </button>
      </div>
    </Sheet>
  );
}

/** Under the payout wallet: a change that waits, the last answer, the wallets it replaced, and the owner's moves. */
export function WalletPanel({ data, onDone }: { data: Data; onDone: () => void }) {
  const [change, setChange] = useState(false);
  const [stop, setStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const w = data.payout;
  const owner = data.role === "owner";
  const open = w.pending[0];
  const mayAsk = (data.partner.state === "active" || data.partner.state === "closed") && !open;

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

  return (
    <>
      {open && (
        <div className="note mt-3">
          <Icon name="calendar" />
          <div>
            <b>{open.confirmedAt ? "Regen Bazaar confirmed the change" : "Waiting for Regen Bazaar"}</b>
            {short(w.current)} → {short(open.address)}. {open.askedBy} signed {stamp(open.askedAt)}.{" "}
            {open.confirmedAt ? `Confirmed ${stamp(open.confirmedAt)}. ` : "Regen Bazaar confirms: not yet. "}The change starts {stamp(open.startsAt)}.
            {error && <span className="errtxt block">{error}</span>}
            {owner && (
              <div className="mt-3">
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void cancel(open.id)}>
                  Cancel the change
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {!open && w.closed && (
        <p className="hint">
          <Icon name="alert" />
          <span>
            {w.closed.status === "declined" ? "Regen Bazaar declined the change" : `${w.closed.by ?? "An owner"} cancelled the change`}, {stamp(w.closed.at)}.
            {w.closed.reason ? ` “${w.closed.reason}”` : ""} Your share goes on to {short(w.current)}.
          </span>
        </p>
      )}
      {w.stopAsk && (
        <p className="hint">
          <Icon name="alert" />
          <span>
            {w.stopAsk.by} asked Regen Bazaar on {stamp(w.stopAsk.at)} to stop the sales of the impacts that pay the old wallet. They stay on sale until it decides.
          </span>
        </p>
      )}
      {w.history.length > 0 && (
        <ul className="pc-facts mt-3">
          {w.history.map((h, i) => (
            <li key={i}>
              <Icon name="wallet" />
              <span>
                <b className="mono">{short(h.address)}</b> until {stamp(h.to)}. {impactsWord(h.impacts)} go on paying it
              </span>
            </li>
          ))}
        </ul>
      )}
      {owner && mayAsk && (
        <div className="pc-links">
          <button type="button" className="textlink pc-start" aria-haspopup="dialog" onClick={() => setChange(true)}>
            <Icon name="wallet" />
            {w.history.length > 0 ? "You cannot use the old wallet? Change the wallet" : "Change the wallet"}
          </button>
          {w.keeping > 0 && !w.stopAsk && (
            <button type="button" className="textlink pc-start" aria-haspopup="dialog" onClick={() => setStop(true)}>
              <Icon name="alert" />
              The wallet is lost: ask to stop their sales
            </button>
          )}
        </div>
      )}
      {!owner && <p className="hint">Changing the payout wallet is for owners.</p>}
      <ChangeSheet open={change} data={data} onClose={() => setChange(false)} onDone={onDone} />
      <StopSheet open={stop} data={data} onClose={() => setStop(false)} onDone={onDone} />
    </>
  );
}
