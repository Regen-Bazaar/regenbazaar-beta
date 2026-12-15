"use client";

// The team's side of a claim: impacts that name the partner, the signed answer, and the note about a false record.
import { useState } from "react";
import { Emblem } from "../ui/Emblem";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { SplitBar } from "../impact/parts";
import { answerSentence, answerText, REASON_MAX, type PartnerAnswer } from "../../lib/partner-claim-text";
import type { CabinetClaim, ClaimState } from "../../lib/partner-claims-list";
import { useSignAt } from "./useSignAt";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const host = (url: string) => url.replace(/^https:\/\//, "").replace(/\/$/, "");

const STATE: Record<ClaimState, [string, string, IconName]> = {
  ask: ["Waiting for you", "mark-warn", "clock"],
  review: ["With the validators", "mark-q", "clock"],
  more: ["More proof asked", "mark-warn", "camera"],
  no: ["You said it is not yours", "mark-q", "x"],
  rejected: ["Not verified", "mark-bad", "x"],
  without: ["Without a partner", "mark-q", "minus"],
  hold: ["On hold", "mark-warn", "pause"],
};

// The server's refusal (lib/partner-answer.ts) when the partnership stopped or ended after the page was read.
const CLOSED = "answers are closed while the partnership is stopped or ended";

export function ClaimRow({ c, records, onAnswer }: { c: CabinetClaim; records: boolean; onAnswer: () => void }) {
  const [label, cls, icon] = records && c.state === "without" ? (["Not confirmed", "mark-q", "x"] as const) : STATE[c.state];
  return (
    <li className="pi-r">
      <Emblem seed={c.submissionId} domain={c.domain} sdgs={c.sdgs} />
      <div className="t">
        <b>{c.title}</b>
        <span className="label">
          {c.creator}, sent {day(c.sentAt)}
        </span>
      </div>
      <div className="s">
        <span className={`mark ${cls}`}>
          <Icon name={icon} className="ic-sm" />
          {label}
        </span>
        {c.why && <span className="label">{c.why}</span>}
      </div>
      <div className="m">
        {c.state === "ask" ? (
          <button type="button" className="btn btn-primary btn-sm pi-act" onClick={onAnswer}>
            Answer
          </button>
        ) : (
          <>
            <span />
            <span />
            <span />
          </>
        )}
      </div>
    </li>
  );
}

type Step = "ask" | "sign" | "no" | "nosign";

export function AnswerSheet({ claim, partner, wallet, onClose, onDone }: { claim: CabinetClaim | null; partner: { id: string; name: string; feeBps: number; state: string; stoppedAt: string | null; changed?: { at: string | null } | null }; wallet: string; onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState<Step>("ask");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [late, setLate] = useState(false);
  const signAt = useSignAt();
  const close = () => {
    setStep("ask");
    setReason("");
    setError("");
    setLate(false);
    onClose();
  };
  const why = reason.replace(/\s+/g, " ").trim();

  async function send(answer: PartnerAnswer) {
    if (!claim || busy) return;
    setBusy(true);
    setError("");
    setStep(answer === "ours" ? "sign" : "nosign");
    try {
      const signer = await signAt(wallet, (got) => `Your wallet is ${got}. Switch it to the wallet you signed in with.`);
      const n = await fetch("/api/creator/nonce", { method: "POST" });
      if (!n.ok) throw new Error("Signing could not start. Nothing was saved.");
      const { nonce } = (await n.json()) as { nonce: string };
      const text = answerText({ answer, partner: partner.name, title: claim.title, reason: answer === "ours" ? "" : why, submissionId: claim.submissionId, creator: claim.creatorWallet, nonce });
      const signature = await signer.sign(text);
      const res = await fetch(`/api/partner/${partner.id}/answer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ submissionId: claim.submissionId, answer, reason: answer === "ours" ? "" : why, nonce, signature }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 409 && body.error === CLOSED) {
        setLate(true);
        setStep("ask");
        onDone(); // read the partner's state and date again
        return;
      }
      if (!res.ok) throw new Error(body.error ?? "Our server did not answer. Nothing was saved.");
      close();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nothing was saved.");
      setStep(answer === "ours" ? "ask" : "no");
    } finally {
      setBusy(false);
    }
  }

  const signing = step === "sign" || step === "nosign";
  const title = signing ? "Sign in your wallet" : step === "no" ? "Not yours?" : "Is this yours?";
  return (
    <Sheet open={!!claim} onClose={close} title={title}>
      {claim && (
        <div className="flex flex-col gap-3.5">
          <div className="walletbox walletbox-l">
            <Emblem seed={claim.submissionId} domain={claim.domain} sdgs={claim.sdgs} />
            <div>
              <b>{claim.title}</b>
              <span className="label">
                {claim.creator}
                {claim.period ? `, ${claim.period}` : ""}
              </span>
            </div>
          </div>
          {step === "ask" && (
            <>
              <div className="card pc-rows">
                {claim.reports && (
                  <div className="ev">
                    <span className="icbox">
                      <Icon name="users" />
                    </span>
                    <div>
                      <b>{claim.reports}</b>
                      <span className="label">what the impact creator reports</span>
                    </div>
                  </div>
                )}
                {claim.proofLinks.map((url) => (
                  <a key={url} className="ev ev-act" href={url} target="_blank" rel="noopener noreferrer nofollow">
                    <span className="icbox">
                      <Icon name="link" />
                    </span>
                    <div>
                      <b className="block truncate" title={url}>{host(url)}</b>
                      <span className="label">the impact creator&apos;s proof</span>
                    </div>
                    <Icon name="out" />
                  </a>
                ))}
              </div>
              <p>Say yes only if this work came through you. A validator then checks the proof.</p>
              <div className="psplit">
                <span>If it is verified and sold</span>
                <SplitBar partner={{ name: "You", feeBps: partner.feeBps }} />
              </div>
            </>
          )}
          {step === "no" && (
            <>
              <ul className="card pc-facts">
                <li>
                  <Icon name="users" />
                  The impact creator sees that you did not confirm it
                </li>
                <li>
                  <Icon name="store" />
                  The impact goes on without a partner, and you get no share of it
                </li>
                <li>
                  <Icon name="lock" />
                  Once the impact is verified, this cannot change
                </li>
              </ul>
              <label>
                <span className="field-label">Why, for the impact creator and the validator</span>
                <textarea className="field" rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: this teacher left the network in October" />
              </label>
            </>
          )}
          {signing && (
            <div className="two-steps">
              <div className="done">
                <b>1. Your answer</b>
                <span className="stt">
                  <Icon name="check" className="ic-sm" />
                  {step === "sign" ? "it is ours" : "not ours"}
                </span>
              </div>
              <div className="on">
                <b>2. Sign</b>
                <span className="stt">
                  <Icon name="clock" className="ic-sm" />
                  waiting for your wallet
                </span>
              </div>
            </div>
          )}
          {signing && (
            <div className="card pc-pad">
              <span className="text-label text-subtle">The message you sign</span>
              <p className="quote">{answerSentence({ answer: step === "sign" ? "ours" : "not_ours", partner: partner.name, title: claim.title, reason: why })}</p>
              <dl className="dl">
                <div>
                  <dt>Impact</dt>
                  <dd>{claim.submissionId}</dd>
                </div>
                <div>
                  <dt>Impact creator</dt>
                  <dd>{claim.creatorWallet}</dd>
                </div>
              </dl>
            </div>
          )}
          {error && (
            <p className="errtxt" role="alert">
              <Icon name="alert" />
              <span>{error}</span>
            </p>
          )}
          {late && (
            <div className="note" role="alert">
              <Icon name="lock" />
              <div>
                <b>This impact can no longer be yours</b>
                {partner.state === "ended"
                  ? `${partner.changed?.at ? `The partnership ended on ${day(partner.changed.at)}. ` : ""}It goes on without a partner.`
                  : partner.state === "closed"
                    ? `New impacts were paused${partner.changed?.at ? ` on ${day(partner.changed.at)}` : ""}. It goes on without a partner, unless the pause ends before a validator verifies it.`
                    : `Regen Bazaar stopped your sales${partner.stoppedAt ? ` on ${day(partner.stoppedAt)}` : ""}. It goes on without a partner, unless sales are resumed before a validator verifies it.`}
              </div>
            </div>
          )}
          {step === "ask" && (
            <>
              <button type="button" className="btn btn-primary btn-block" disabled={busy || late} onClick={() => void send("ours")}>
                <Icon name="sign" />
                Yes, sign that it is ours
              </button>
              <button type="button" className="btn btn-secondary btn-block" disabled={busy || late} onClick={() => (setError(""), setStep("no"))}>
                No, it is not ours
              </button>
            </>
          )}
          {step === "no" && (
            <>
              <button type="button" className="btn btn-primary btn-block" disabled={busy || !why} onClick={() => void send("not_ours")}>
                <Icon name="sign" />
                Sign that it is not ours
              </button>
              <button type="button" className="textlink self-center" onClick={() => (setError(""), setStep("ask"))}>
                Back
              </button>
            </>
          )}
          {signing && (
            <>
              <button type="button" className="btn btn-primary btn-block" disabled>
                <Icon name="spin" />
                Confirm in your wallet…
              </button>
              <p className="hint !mt-0">
                <Icon name="lock" />
                <span>No fee, nothing goes on-chain.</span>
              </p>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

export function FalseRecord({ partnerId, impacts }: { partnerId: string; impacts: { submissionId: string; title: string }[] }) {
  const [open, setOpen] = useState(false);
  const [which, setWhich] = useState("");
  const [text, setText] = useState("");
  const [state, setState] = useState<"" | "busy" | "sent">("");
  const [error, setError] = useState("");
  const chosen = which || impacts[0]?.submissionId || "";
  if (!impacts.length) return null;

  async function send() {
    setState("busy");
    setError("");
    const res = await fetch(`/api/partner/${partnerId}/false-record`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ submissionId: chosen, text }) }).catch(() => null);
    const body = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : {};
    if (res?.ok) {
      setState("sent");
      setText("");
    } else {
      setState("");
      setError(body.error ?? "Our server did not answer. Nothing was sent.");
    }
  }

  return (
    <>
      <button type="button" className="textlink pc-start" aria-haspopup="dialog" onClick={() => (setState(""), setOpen(true))}>
        <Icon name="flag" />
        Tell us about a false record
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="A record turned out false?">
        {state === "sent" ? (
          <p role="status">Sent to the validators. The impact stays on sale until they decide.</p>
        ) : (
          <div className="flex flex-col gap-3.5">
            <label>
              <span className="field-label">Which impact</span>
              <select className="field" value={chosen} onChange={(e) => setWhich(e.target.value)}>
                {impacts.map((i) => (
                  <option key={i.submissionId} value={i.submissionId}>
                    {i.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="field-label">What is wrong</span>
              <textarea className="field" rows={4} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <ul className="card pc-facts">
              <li>
                <Icon name="shield" />
                The validators read it and decide what to do
              </li>
              <li>
                <Icon name="store" />
                The impact stays on sale until they decide
              </li>
            </ul>
            {error && (
              <p className="errtxt" role="alert">
                <Icon name="alert" />
                <span>{error}</span>
              </p>
            )}
            <button type="button" className="btn btn-primary btn-block" disabled={state === "busy" || text.trim().length < 5} onClick={() => void send()}>
              {state === "busy" ? "Sending…" : "Send to the validators"}
            </button>
          </div>
        )}
      </Sheet>
    </>
  );
}
