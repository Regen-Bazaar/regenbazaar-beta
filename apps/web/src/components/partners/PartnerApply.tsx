"use client";

// /partners/apply: sign in, send the application, and read our answer on the same address.
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { IMPACT_AREAS } from "@rb/impact-engine";
import { EMPTY_APPLICATION, LIMITS, checkApplication, type ApplicationErrors, type ApplicationFields } from "../../lib/partner-application-form";
import type { ApplicantState, MyApplication } from "../../lib/partner-applications";
import { CreatorSignIn, useCreatorSession } from "../my-impact/CreatorSignIn";
import { areaIcon, areaName } from "../my-impact/data";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { ApplicationText } from "./ApplicationText";
import "./partners.css";
import "./cabinet.css";

const date = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dateTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

type Step = { mark?: "done" | "now" | "bad"; icon: IconName; title: string; text?: string };

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="ptl">
      {steps.map((s) => (
        <li key={s.title} className={s.mark ?? ""} aria-current={s.mark === "now" ? "step" : undefined}>
          <i aria-hidden="true">
            <Icon name={s.icon} />
          </i>
          <span className="min-w-0 break-words">
            <b>{s.title}</b>
            {s.text && <span className="label">{s.text}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

const WhatNext = () => (
  <section className="sec">
    <h2>What happens next</h2>
    <div className="card pc-pad">
      <Steps
        steps={[
          { icon: "eye", title: "We read it", text: "Usually 2 days" },
          { icon: "chat", title: "We write to you", text: "And agree on the details" },
          { icon: "link", title: "You get a link and sign the terms" },
          { icon: "store", title: "Impact creators can name you" },
        ]}
      />
    </div>
  </section>
);

const Frame = ({ title, children }: { title: string; children: ReactNode }) => (
  <>
    <Link href="/partners" className="backlink">
      <Icon name="back" />
      Partners
    </Link>
    <h1>{title}</h1>
    {children}
  </>
);

function Note({ icon, title, bad, children }: { icon: IconName; title: string; bad?: boolean; children: ReactNode }) {
  return (
    <div className={`note ${bad ? "note-bad" : ""}`} role="alert">
      <Icon name={icon} />
      <div>
        <b>{title}</b>
        {children}
      </div>
    </div>
  );
}

export function PartnerApply() {
  const session = useCreatorSession();
  const [data, setData] = useState<ApplicantState | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(false); // writing a new one after an answer

  const load = useCallback(async () => {
    setFailed(false);
    const r = await fetch("/api/partner/apply", { cache: "no-store" }).catch(() => null);
    if (r?.status === 401) return void session.refresh();
    if (!r?.ok) return setFailed(true);
    setData((await r.json()) as ApplicantState);
  }, [session.refresh]);

  useEffect(() => {
    if (session.wallet) void load();
    else setData(null);
  }, [session.wallet, load]);

  if (session.wallet === null) {
    return (
      <Frame title="Become a partner">
        <div className="pc-cols">
          <div className="pc-col">
            <CreatorSignIn title="Sign in, then tell us about your work" text="About 5 minutes. You see our answer here when you come back." icon="text" partner="button" onSignedIn={() => void session.refresh()} />
          </div>
          <WhatNext />
        </div>
      </Frame>
    );
  }

  if (failed) {
    return (
      <Frame title="Become a partner">
        <Note icon="alert" title="This page cannot be read just now">
          Nothing was changed.
          <button type="button" className="btn btn-secondary btn-sm mt-3 flex w-fit" onClick={() => void load()}>
            <Icon name="refresh" />
            Try again
          </button>
        </Note>
      </Frame>
    );
  }

  if (!data) {
    return (
      <Frame title="Become a partner">
        <div className="pc-col" aria-busy="true" aria-label="Loading">
          <span className="skel h-[120px]" />
          <span className="skel h-[200px]" />
        </div>
      </Frame>
    );
  }

  const signOut = (
    <button type="button" className="textlink pc-start" onClick={() => void session.signOut()}>
      Sign out of this wallet
    </button>
  );

  if (data.member) {
    return (
      <Frame title="Become a partner">
        <Note icon="users" title={`This wallet is in the team of ${data.member.name}`}>
          To apply for another organisation, sign in with another wallet.
          <Link href="/partner" className="btn btn-secondary btn-sm mt-3 flex w-fit">
            Open the cabinet
          </Link>
        </Note>
        {signOut}
      </Frame>
    );
  }

  const a = data.application;
  if (a && !again) {
    return (
      <Answer application={a} onAgain={() => setAgain(true)}>
        {signOut}
      </Answer>
    );
  }

  return (
    <Frame title="Become a partner">
      <div className="pc-cols">
        <div className="pc-col">
          <Form
            start={a?.fields ?? EMPTY_APPLICATION}
            sent={async () => {
              setAgain(false);
              await load();
              window.scrollTo(0, 0);
            }}
            changed={async () => {
              setAgain(false);
              await load();
            }}
          />
          {signOut}
        </div>
        <WhatNext />
      </div>
    </Frame>
  );
}

function Answer({ application: a, onAgain, children }: { application: MyApplication; onAgain: () => void; children: ReactNode }) {
  const [reading, setReading] = useState(false);
  const sent: Step = { mark: "done", icon: "check", title: "Sent", text: dateTime(a.sentAt) };
  const [title, steps]: [string, Step[]] =
    a.status === "declined"
      ? ["Not this time", [sent, { mark: "bad", icon: "x", title: "Declined", text: a.decidedAt ? date(a.decidedAt) : undefined }]]
      : a.status === "offered"
        ? [
            "We wrote to you",
            [
              sent,
              { mark: "done", icon: "check", title: "Read", text: a.decidedAt ? date(a.decidedAt) : undefined },
              { mark: a.linkUntil ? "now" : "done", icon: "link", title: "Your invitation link is in the message", text: a.linkUntil ? `It works once, until ${date(a.linkUntil)}` : undefined },
              { icon: "store", title: "Impact creators can name you" },
            ],
          ]
        : [
            "We have your application",
            [
              sent,
              { mark: "now", icon: "eye", title: "We read it", text: "Usually 2 days" },
              { icon: "chat", title: `We write to ${a.fields.contact}` },
              { icon: "link", title: "You get a link and sign the terms" },
            ],
          ];
  const site = a.fields.website.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return (
    <Frame title={title}>
      <div className="pc-cols">
        <div className="pc-col">
          <div className="card pc-pad">
            <Steps steps={steps} />
            {a.status === "declined" && a.reason && (
              <div>
                <span className="field-label">Why</span>
                <p className="quote">“{a.reason}”</p>
              </div>
            )}
            {!a.open && (
              <button type="button" className="btn btn-primary btn-block" onClick={onAgain}>
                <Icon name="edit" />
                {a.status === "declined" ? "Change it and send again" : "Send a new application"}
              </button>
            )}
          </div>
          {children}
        </div>
        <section className="sec">
          <h2>What you sent</h2>
          <div className="card pc-pad">
            <div className="walletbox">
              <span className="plogo" aria-hidden="true">
                {a.fields.name.slice(0, 1).toUpperCase()}
              </span>
              <div>
                <b>{a.fields.name}</b>
                <span className="label break-all">
                  {site}, {a.fields.countries}
                </span>
              </div>
            </div>
            <button type="button" className="textlink pc-start" aria-haspopup="dialog" onClick={() => setReading(true)}>
              <Icon name="text" />
              Read the application
            </button>
          </div>
        </section>
      </div>
      <Sheet open={reading} onClose={() => setReading(false)} title="What you sent">
        <ApplicationText fields={a.fields} contactLabel="Contact" />
      </Sheet>
    </Frame>
  );
}

type Refusal = "rate" | "content" | "server" | "";

function Form({ start, sent, changed }: { start: ApplicationFields; sent: () => Promise<void>; changed: () => Promise<void> }) {
  const [f, setF] = useState(start);
  const [errors, setErrors] = useState<ApplicationErrors>({});
  const [refused, setRefused] = useState<Refusal>("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ApplicationFields>) => {
    setF((cur) => ({ ...cur, ...patch }));
    setErrors((cur) => {
      const next = { ...cur };
      for (const k of Object.keys(patch) as (keyof ApplicationFields)[]) delete next[k];
      return next;
    });
  };
  const wrong = Object.keys(errors).length;

  async function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const check = checkApplication(f);
    setErrors(check.errors);
    setRefused("");
    const first = Object.keys(check.errors)[0];
    if (first) {
      (e.currentTarget.querySelector(`[data-field="${first}"]`) as HTMLElement | null)?.focus();
      return;
    }
    setBusy(true);
    const res = await fetch("/api/partner/apply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(check.fields) }).catch(() => null);
    const body = res ? ((await res.json().catch(() => ({}))) as { code?: string; errors?: ApplicationErrors }) : {};
    if (res?.ok) await sent();
    else if (res?.status === 429) setRefused("rate");
    else if (body.code === "content") setRefused("content");
    else if (body.code === "fields" && body.errors) setErrors(body.errors);
    else if (body.code === "member" || body.code === "open" || res?.status === 401) await changed();
    else setRefused("server");
    setBusy(false);
  }

  const text = (key: Exclude<keyof ApplicationFields, "domains">, label: string, hint?: ReactNode, area = false) => {
    const props = {
      className: "field",
      value: f[key],
      maxLength: LIMITS[key],
      "data-field": key,
      "aria-invalid": !!errors[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ [key]: e.target.value }),
    };
    return (
      <label>
        <span className="field-label">{label}</span>
        {area ? <textarea rows={3} {...props} /> : <input {...props} />}
        {errors[key] && (
          <span className="errtxt">
            <Icon name="alert" />
            <span>{errors[key]}</span>
          </span>
        )}
        {hint}
      </label>
    );
  };
  const hint = (icon: IconName, words: string) => (
    <span className="hint">
      <Icon name={icon} />
      <span>{words}</span>
    </span>
  );

  return (
    <form className="pc-col" noValidate onSubmit={(e) => void send(e)}>
      <section className="sec">
        <h2>Who you are</h2>
        <div className="card pc-pad">
          {text("name", "Name of the app or organisation")}
          {text("website", "Website")}
          {text("contact", "Email or Telegram", hint("lock", "Only Regen Bazaar sees it."))}
        </div>
      </section>
      <section className="sec">
        <h2>The work</h2>
        <div className="card pc-pad">
          <div>
            <span className="field-label" id="kind-label">
              What kind of impact
            </span>
            <div className="chips flex-wrap" role="group" aria-labelledby="kind-label">
              {IMPACT_AREAS.map((area, i) => (
                <button
                  key={area}
                  type="button"
                  className="chip"
                  data-field={i === 0 ? "domains" : undefined}
                  aria-pressed={f.domains.includes(area)}
                  onClick={() => set({ domains: f.domains.includes(area) ? f.domains.filter((d) => d !== area) : [...f.domains, area] })}
                >
                  <Icon name={areaIcon(area)} />
                  {areaName(area)}
                </button>
              ))}
            </div>
            {errors.domains && (
              <span className="errtxt">
                <Icon name="alert" />
                <span>{errors.domains}</span>
              </span>
            )}
          </div>
          {text("whoDoes", "Who does it", hint("users", "Your users, members or volunteers. If you do the work yourself, tokenize it as an impact creator."), true)}
          <div className="pc-two">
            {text("countries", "Countries")}
            {text("volume", "How much in a month, roughly")}
          </div>
        </div>
      </section>
      <section className="sec">
        <h2>The record</h2>
        <div className="card pc-pad">
          {text("recordUrl", "Where we can open it")}
          {text("recordCheck", "Who checks it, and how", undefined, true)}
        </div>
      </section>
      {wrong > 0 && (
        <Note icon="alert" title={`${wrong} ${wrong === 1 ? "thing" : "things"} to fix before sending`} bad>
          {wrong === 1 ? "It is" : "They are"} marked in red above.
        </Note>
      )}
      {refused === "rate" && (
        <Note icon="clock" title="Not sent: too many tries" bad>
          Your text is kept on this page. Send it again in an hour.
        </Note>
      )}
      {refused === "content" && (
        <Note icon="alert" title="Not sent: the text did not pass our content check" bad>
          Change the words and send again.
        </Note>
      )}
      {refused === "server" && (
        <Note icon="alert" title="Not sent: our server did not answer" bad>
          Your text is kept on this page. Send it again.
        </Note>
      )}
      <button type="submit" className="btn btn-primary btn-block pc-send" disabled={busy}>
        {busy ? "Sending…" : "Send the application"}
      </button>
    </form>
  );
}
