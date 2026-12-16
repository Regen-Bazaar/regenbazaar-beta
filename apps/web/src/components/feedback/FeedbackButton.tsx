"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";
import { FEEDBACK_MAX, FEEDBACK_MIN, type FeedbackTopic } from "../../lib/feedback";
import { useNetwork } from "../NetworkProvider";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";

const TOPICS: { key: FeedbackTopic; label: string; icon?: IconName }[] = [
  { key: "wallet", label: "Wallet", icon: "wallet" },
  { key: "tokens", label: "Test tokens", icon: "drop" },
  { key: "buying", label: "Buying", icon: "store" },
  { key: "tokenizing", label: "Tokenizing", icon: "plus" },
  { key: "other", label: "Other" },
];

const PAGE_NAMES: [RegExp, string][] = [
  [/^\/$/, "Home"],
  [/^\/marketplace/, "Marketplace"],
  [/^\/submission\//, "Impact page"],
  [/^\/tokenize/, "Tokenize"],
  [/^\/portfolio/, "My impact"],
  [/^\/my-impacts/, "My impacts"],
  [/^\/leaderboard/, "Ranks"],
  [/^\/guide/, "Guide"],
  [/^\/methodology/, "How impact is scored"],
  [/^\/roadmap/, "Roadmap"],
  [/^\/terms/, "Terms of use"],
  [/^\/privacy/, "Privacy"],
  [/^\/verify/, "Validator cabinet"],
  [/^\/partner(\/|$)/, "Partner cabinet"],
];

/** "Where did you get stuck?": a short message to the team, kept privately. No wallet address is sent. */
export function FeedbackButton({ label = "Tell us where you got stuck", className = "textlink", icon = "chat", topic: firstTopic = "other", about }: { label?: string; className?: string; icon?: IconName | null; topic?: FeedbackTopic; about?: string }) {
  const path = usePathname() ?? "/";
  const { chain } = useNetwork();
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState<FeedbackTopic>(firstTopic);
  const [text, setText] = useState("");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const pageName = PAGE_NAMES.find(([re]) => re.test(path))?.[1] ?? "this page";

  const send = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic, text: about ? `Partner: ${about}\n${text}`.slice(0, FEEDBACK_MAX) : text, page: path, contact: contact.trim() || undefined }) });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) return setError(d.error ?? "It was not sent. Try again.");
      setSent(true);
      setText("");
    } catch {
      setError("It was not sent. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setSent(false);
          setError("");
          setOpen(true);
        }}
      >
        {icon && <Icon name={icon} />}
        {label}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={sent ? "Sent. Thank you" : about ? "Write to Regen Bazaar" : "Where did you get stuck?"}>
        {sent ? (
          <>
            <p className="note note-ok">
              <Icon name="check" />
              <span>The Regen Bazaar team reads every message. {contact.trim() ? "We answer to the contact you left." : "You left no contact, so we cannot answer you directly."}</span>
            </p>
            <button type="button" className="btn btn-primary btn-block" onClick={() => setOpen(false)}>
              Close
            </button>
          </>
        ) : (
          <>
            {!about && (
            <div className="chips" role="group" aria-label="Where">
              {TOPICS.map((t) => (
                <button key={t.key} type="button" className="chip" aria-pressed={topic === t.key} onClick={() => setTopic(t.key)}>
                  {t.icon && <Icon name={t.icon} />}
                  {t.label}
                </button>
              ))}
            </div>
            )}
            <div>
              <label className="field-label" htmlFor="fb-text">
                {about ? "Your message" : "What happened"}
              </label>
              <textarea id="fb-text" className="field min-h-[120px]" value={text} maxLength={FEEDBACK_MAX} onChange={(e) => setText(e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="fb-contact">
                Where to answer you <span className="font-normal text-subtle">(optional)</span>
              </label>
              <input id="fb-contact" className="field" value={contact} maxLength={200} placeholder="Email or a messenger name" autoComplete="email" onChange={(e) => setContact(e.target.value)} />
            </div>
            <p className="hint">
              <Icon name="eye" />
              {about ? "Sent with your partner name and this page. Only the Regen Bazaar team reads it." : `Sent with the page you are on: ${pageName}, ${chain.name}. No wallet address. The Regen Bazaar team reads it.`}
            </p>
            {error && (
              <p className="note note-bad" role="alert">
                <Icon name="alert" />
                <span>{error}</span>
              </p>
            )}
            <button type="button" className="btn btn-primary btn-block" disabled={busy || text.trim().length < FEEDBACK_MIN} onClick={() => void send()}>
              {busy ? "Sending…" : "Send"}
            </button>
            {!about && (
              <a href="https://t.me/regen_bazaar" target="_blank" rel="noopener noreferrer" className="textlink self-center">
                <Icon name="chat" />
                Or ask in the community chat
              </a>
            )}
          </>
        )}
      </Sheet>
    </>
  );
}
