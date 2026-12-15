"use client";

// The partner cabinet: Overview, Impacts, Sales and payouts, Team and wallet. Everything comes from
// GET /api/partner/<id>, which answers only active members. The team can answer a creator's claim and report a
// false record; nothing else here changes anything.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { getAddress, isAddress } from "viem";
import type { Cabinet, CabinetImpact, ImpactStatus } from "../../lib/partner-cabinet";
import type { Membership, MemberRole } from "../../lib/partner-members";
import { CreatorSignIn, useCreatorSession } from "../my-impact/CreatorSignIn";
import { FeedbackButton } from "../feedback/FeedbackButton";
import { RESALE_PARTNER_BPS, bpsToPercent } from "../../lib/partner-share";
import { SplitBar } from "../impact/parts";
import { Emblem } from "../ui/Emblem";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { PartnerLogo } from "./PartnerBits";
import { AnswerSheet, ClaimRow, FalseRecord } from "./CabinetClaims";
import { EndAskNote, OwnerMoves } from "./OwnerMoves";
import { WalletPanel } from "./WalletPanel";
import { EmailPanel } from "./EmailPanel";
import { ProfilePanel } from "./ProfilePanel";
import { RemoveButton, TeamEdit } from "./TeamEdit";
import type { CabinetClaim } from "../../lib/partner-claims-list";
import "./partners.css";
import "./cabinet.css";

type Data = Cabinet & { wallet: string; role: MemberRole };
type Tab = "overview" | "impacts" | "sales" | "profile" | "team";

const TABS: [Tab, string, IconName][] = [
  ["overview", "Overview", "grid"],
  ["impacts", "Impacts", "layers"],
  ["sales", "Sales", "wallet"],
  ["profile", "Profile", "list"],
  ["team", "Team and wallet", "users"],
];

// One spelling of an address everywhere: the checksum case.
const full = (w: string) => (isAddress(w, { strict: false }) ? getAddress(w) : w);
const short = (w: string) => `${full(w).slice(0, 6)}…${full(w).slice(-4)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const editionsWord = (n: number) => `${n} ${n === 1 ? "edition" : "editions"}`;

/** An amount on screen: four decimals, rounded; an amount that would read as zero stays exact. */
function four(amount: string): string {
  const [whole, part = ""] = amount.split(".");
  if (part.length <= 4) return amount;
  const units = BigInt(whole + part.slice(0, 4)) + BigInt(part[4] >= "5" ? 1 : 0);
  if (units === BigInt(0)) return amount;
  const s = units.toString().padStart(5, "0");
  return `${s.slice(0, -4)}.${s.slice(-4)}`;
}

const STATE: Record<Data["partner"]["state"], [string, string, IconName]> = {
  active: ["Active", "", "check"],
  waiting: ["Waiting for Regen Bazaar", "mark-warn", "clock"],
  closed: ["New impacts paused", "mark-warn", "pause"],
  suspended: ["Sales stopped", "mark-bad", "lock"],
  ended: ["Ended", "mark-q", "calendar"],
};

const STATUS: Record<ImpactStatus, [string, string, IconName]> = {
  sale: ["On sale", "", "store"],
  sold: ["Sold out", "", "check"],
  paused: ["Sales paused", "mark-warn", "pause"],
  withdrawn: ["Withdrawn", "mark-bad", "x"],
  removed: ["Partner removed", "mark-q", "minus"],
};

export function PartnerCabinet({ tab, chosen }: { tab?: string; chosen?: string }) {
  const session = useCreatorSession();
  const [mine, setMine] = useState<Membership[] | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  const [answering, setAnswering] = useState<CabinetClaim | null>(null);

  const asked = useRef(""); // the partner of the latest request: a late answer for another one is dropped
  const strip = useRef<HTMLElement>(null);
  const current: Tab = TABS.some(([t]) => t === tab) ? (tab as Tab) : "overview";
  const partnerId = mine?.find((m) => m.partnerId === chosen)?.partnerId ?? mine?.[0]?.partnerId;
  const { refresh } = session;

  const loadList = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch("/api/partner", { cache: "no-store" });
      if (r.status === 401) return void (await refresh());
      if (!r.ok) throw new Error();
      setMine(((await r.json()) as { partners: Membership[] }).partners);
    } catch {
      setFailed(true);
    }
  }, [refresh]);

  const loadOne = useCallback(
    async (id: string) => {
      asked.current = id;
      setFailed(false);
      try {
        const r = await fetch(`/api/partner/${id}`, { cache: "no-store" });
        if (r.status === 401) return void (await refresh());
        // 404: this wallet is no longer in the team. The list says which partners are left.
        if (r.status === 404) return void (await loadList());
        if (!r.ok) throw new Error();
        const answer = (await r.json()) as Data;
        if (asked.current === id) setData(answer);
      } catch {
        if (asked.current === id) setFailed(true);
      }
    },
    [refresh, loadList],
  );

  useEffect(() => {
    setMine(null);
    setData(null);
    if (session.wallet) void loadList();
  }, [session.wallet, loadList]);

  // Read again on every change of tab, so a removed member and a new sale show at once.
  useEffect(() => {
    if (partnerId) void loadOne(partnerId);
  }, [partnerId, current, loadOne]);

  // Bring the current tab into view inside the strip only: the page itself must not move.
  const shown = data?.partner.id;
  useEffect(() => {
    const nav = strip.current;
    const tabEl = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !tabEl) return;
    const left = tabEl.getBoundingClientRect().left - nav.getBoundingClientRect().left;
    if (left < 0 || left + tabEl.offsetWidth > nav.clientWidth) nav.scrollLeft += left - 16;
  }, [current, shown, partnerId]);

  if (session.wallet === undefined) return <Loading />;
  if (!session.wallet) {
    return (
      <>
        <h1>Partner cabinet</h1>
        <div className="narrow pc-col">
          <CreatorSignIn icon="users" partner="steps" title="Sign in to see your partner page" text="Your impacts, your sales and your team." onSignedIn={() => void session.refresh()} />
          <Link href="/partners" className="textlink pc-start">
            <Icon name="plus" />
            Not a partner yet? Become one
          </Link>
        </div>
      </>
    );
  }
  const retry = () => void (partnerId ? loadOne(partnerId) : loadList());
  if (!mine) {
    if (!failed) return <Loading />;
    return (
      <>
        <h1>Partner cabinet</h1>
        <Unread what="Your partner page" retry={retry} />
      </>
    );
  }
  if (mine.length === 0) return <NotMember wallet={session.wallet} signOut={() => void session.signOut()} />;
  const loaded = data && data.partner.id === partnerId ? data : null;
  if (!loaded && !failed) return <Loading />;

  // The frame stays when the partner's record cannot be read: its name and the tabs come from the list.
  const own = mine.find((m) => m.partnerId === partnerId)!;
  const head = loaded?.partner ?? own;
  const waiting = loaded?.partner.state === "waiting";
  const toAnswer = loaded?.claims.filter((c) => c.state === "ask").length ?? 0;
  const href = (t: Tab, id = own.partnerId) => `/partner?tab=${t}${mine.length > 1 ? `&p=${id}` : ""}`;

  return (
    <>
      <header className="pc-head">
        <PartnerLogo partner={head} />
        <div>
          <h1 className={head.name.length > 28 ? "long" : ""}>{head.name}</h1>
          {loaded && <Marks data={loaded} />}
        </div>
      </header>
      {mine.length > 1 && (
        <button type="button" className="namedbtn pc-switch" aria-haspopup="dialog" onClick={() => setSwitching(true)}>
          <Icon name="switch" />
          Switch partner
          <Icon name="down" />
        </button>
      )}
      {loaded && waiting && <Waiting data={loaded} />}
      {!waiting && (
      <nav ref={strip} className="chips-scroll pc-tabs" aria-label="Partner cabinet">
        {TABS.map(([t, label, icon]) => (
          <Link key={t} className="chip" href={href(t)} aria-current={t === current ? "page" : undefined} scroll={false}>
            <Icon name={icon} />
            {label}
            {t === "impacts" && toAnswer > 0 && <span className="pc-count">{toAnswer}</span>}
          </Link>
        ))}
      </nav>
      )}

      {!loaded && <Unread what={current === "impacts" ? "Your impacts" : "Your partner page"} retry={retry} />}
      {loaded && !waiting && current === "overview" && <Overview data={loaded} impactsHref={href("impacts")} onDone={retry} />}
      {loaded && !waiting && current === "impacts" && <Impacts data={loaded} onAnswer={setAnswering} />}
      {loaded && !waiting && current === "sales" && <Sales data={loaded} impactsHref={href("impacts")} retry={retry} />}
      {loaded && !waiting && current === "profile" && <ProfilePanel key={loaded.profile.pending?.sentAt ?? "none"} data={loaded} onDone={retry} />}
      {loaded && !waiting && current === "team" && <Team data={loaded} onDone={retry} />}

      {loaded && <AnswerSheet claim={answering} partner={loaded.partner} wallet={loaded.wallet} onClose={() => setAnswering(null)} onDone={retry} />}

      <Sheet open={switching} onClose={() => setSwitching(false)} title="Your partners">
        <div className="popt" role="radiogroup" aria-label="Your partners">
          {[...mine].sort((a, b) => Number(b.partnerId === partnerId) - Number(a.partnerId === partnerId)).map((m) => {
            const on = m.partnerId === partnerId;
            return (
              <button
                key={m.partnerId}
                type="button"
                role="radio"
                aria-checked={on}
                className={`opt ${on ? "opt-on" : ""}`}
                onClick={() => {
                  setSwitching(false);
                  router.push(href(current, m.partnerId));
                }}
              >
                <PartnerLogo partner={m} />
                <span>
                  <b>{m.name}</b>
                  <span className="label">{m.role === "owner" ? "You are an owner" : "You are a member"}</span>
                </span>
                {on ? <Icon name="check" /> : <span />}
              </button>
            );
          })}
        </div>
      </Sheet>
    </>
  );
}

function Marks({ data }: { data: Data }) {
  const p = data.partner;
  const [stateText, stateClass, stateIcon] = STATE[p.state];
  return (
    <div className="pc-marks">
      <span className={`mark ${p.state === "active" && p.endAsk ? "mark-warn" : stateClass}`}>
        <Icon name={p.state === "active" && p.endAsk ? "clock" : stateIcon} className="ic-sm" />
        {p.state === "ended" && p.endedAt ? `Ended ${day(p.endedAt)}` : p.state === "active" && p.endAsk ? "Ending requested" : stateText}
      </span>
      {data.role === "member" && (
        <span className="mark mark-q">
          <Icon name="user" className="ic-sm" />
          Member
        </span>
      )}
    </div>
  );
}

function Loading() {
  return (
    <div className="pc-col" aria-busy="true" aria-label="Loading">
      <span className="skel h-[72px] max-w-[640px]" />
      <span className="skel h-[120px]" />
      <span className="skel h-[200px]" />
    </div>
  );
}

function State({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <div className="card state">
      <span className="medal medal-off">
        <Icon name={icon} />
      </span>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** Amber note for something that cannot be read, with the way to try again. */
function Warn({ title, text, retry, children }: { title: string; text: string; retry: () => void; children?: ReactNode }) {
  return (
    <div className="narrow">
      <div className="note" role="alert">
        <Icon name="alert" />
        <div>
          <b>{title}</b>
          {text}
          <div className="pc-links mt-3">
            <button type="button" className="btn btn-secondary btn-sm" onClick={retry}>
              <Icon name="refresh" />
              Try again
            </button>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

const Unread = ({ what, retry }: { what: string; retry: () => void }) => <Warn title={`${what} cannot be read just now`} text="Nothing is lost. Try again in a minute." retry={retry} />;

function Row({ left, title, sub, right }: { left: ReactNode; title: ReactNode; sub: ReactNode; right?: ReactNode }) {
  return (
    <div className={`ev ${right ? "ev-act" : ""}`}>
      {left}
      <div>
        <b>{title}</b>
        <span className="label">{sub}</span>
      </div>
      {right}
    </div>
  );
}

const Box = ({ icon }: { icon: IconName }) => (
  <span className="icbox">
    <Icon name={icon} />
  </span>
);

function NotMember({ wallet, signOut }: { wallet: string; signOut: () => void }) {
  return (
    <>
      <h1>Partner cabinet</h1>
      <div className="narrow">
        <State icon="lock" title="This wallet is not in a partner's team">
          <p>
            You signed in as <b className="mono">{short(wallet)}</b>.
          </p>
          <div className="card pc-rows w-full text-left">
            <Row left={<Box icon="link" />} title="You have an invitation link" sub="Open it. It adds this wallet to the team." />
            <Row left={<Box icon="users" />} title="Your organisation is already a partner" sub="Ask Regen Bazaar to add this wallet." />
            <Row left={<Box icon="refresh" />} title="You use another wallet there" sub="Sign out and sign in with that one." />
          </div>
          <div className="pc-links justify-center">
            <Link className="btn btn-primary" href="/partners">
              Become a partner
            </Link>
            <button type="button" className="textlink" onClick={signOut}>
              Sign out
            </button>
          </div>
        </State>
      </div>
    </>
  );
}

function Share({ data }: { data: Data }) {
  return (
    <section className="sec">
      <h2>Your share</h2>
      <div className="card pc-pad">
        <div className="psplit">
          <span>When an edition is sold</span>
          <SplitBar partner={{ name: "You", feeBps: data.partner.feeBps }} />
        </div>
        <Wallet address={data.partner.payoutAddress} text="gets your share inside each purchase" />
      </div>
    </section>
  );
}

function walletLine(data: Data): string {
  const w = data.payout.currentSince;
  if (w) return `${w.kind === "safe" ? "A shared wallet (Safe)" : "An ordinary wallet"}, since ${day(w.at)}`;
  if (data.safeSince) return `A shared wallet (Safe), since ${day(data.safeSince)}`;
  if (data.signed) return `An ordinary wallet, since ${day(data.signed.at)}`;
  return "gets your share inside each purchase";
}

function Wallet({ address, text }: { address: string; text: string }) {
  return (
    <div className="walletbox">
      <Box icon="wallet" />
      <div>
        <b className="mono">{short(address)}</b>
        <span className="label">{text}</span>
      </div>
    </div>
  );
}

const PublicLink = ({ path }: { path: string | null }) =>
  path ? (
    <Link className="textlink pc-start" href={path}>
      <Icon name="eye" />
      See your public page
    </Link>
  ) : null;

const moment = (iso: string) => `${day(iso)}, ${new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;

/** Signed, not yet activated: where things stand. */
function Waiting({ data }: { data: Data }) {
  const s = data.signed;
  const steps: [string, IconName, string, string][] = [
    ["done", "check", "You signed the terms", s ? `${moment(s.at)}, wallet ${short(s.wallet)}` : ""],
    ["now", "clock", "Regen Bazaar checks your payout wallet", "Usually 2 days"],
    ["", "store", "Your page opens", "Impact creators can then name you when they tokenize"],
  ];
  return (
    <div className="pc-cols">
      <div className="pc-col">
        <section className="sec">
          <h2>You signed. One step is left</h2>
          <div className="card pc-pad">
            <ol className="ptl">
              {steps.map(([cls, icon, title, sub]) => (
                <li key={title} className={cls}>
                  <i>
                    <Icon name={icon} />
                  </i>
                  <div>
                    <b>{title}</b>
                    <span className="label">{sub}</span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </div>
      <div className="pc-col">
        <Share data={data} />
        <SignedTerms data={data} />
      </div>
    </div>
  );
}

function SignedTerms({ data }: { data: Data }) {
  const [open, setOpen] = useState(false);
  const { signed, partner } = data;
  if (!signed) return null;
  const title = `Partner terms, version ${signed.termsVersion}`;
  const resale = partner.feeBps === RESALE_PARTNER_BPS ? "of each resale" : `${bpsToPercent(RESALE_PARTNER_BPS)} of each resale`;
  const summary: [string, string][] = [
    ["Your share", `${bpsToPercent(partner.feeBps)} of each sale and ${resale}. It never changes.`],
    ["You promise", "Your records are true. You tell us about a false one. The same work is sold only here."],
    ["Regen Bazaar may", "Pause new impacts from you, stop your sales while it checks a problem, or end the partnership."],
  ];
  return (
    <section className="sec">
      <h2>{signed.wallet.toLowerCase() === data.wallet.toLowerCase() ? "What you signed" : `What ${signed.name} signed`}</h2>
      <button type="button" className="opt" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="icbox">
          <Icon name="sign" />
        </span>
        <span>
          <b>{title}</b>
          <span className="label">
            Signed by {signed.name}, {day(signed.at)}
          </span>
        </span>
        <Icon name="chev" />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={title}>
        <p className="fact">
          <Icon name="sign" />
          Signed by {signed.name}, {moment(signed.at)}
        </p>
        <p className="fact">
          <Icon name="wallet" />
          With wallet {short(signed.wallet)}
        </p>
        <div className="card pc-pad">
          {summary.map(([head, text]) => (
            <div key={head}>
              <h3 className="font-semibold">{head}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
        <a className="textlink self-start" download="regen-bazaar-partner-terms.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(signed.text)}`}>
          <Icon name="download" />
          Download the full text
        </a>
      </Sheet>
    </section>
  );
}

/** What waits for the team: claims nobody answered. */
function NeedsYou({ claims, href }: { claims: CabinetClaim[]; href: string }) {
  const count = claims.length;
  if (!count) return null;
  const first = claims[0];
  return (
    <section className="sec">
      <h2>Needs you</h2>
      <div className="card pc-rows">
        <Row
          left={<Emblem seed={first.submissionId} domain={first.domain} sdgs={first.sdgs} />}
          title={`${count} ${count === 1 ? "impact names" : "impacts name"} you as their partner`}
          sub="Say if they are yours"
          right={
            <Link className="btn btn-primary btn-sm" href={href}>
              Answer
            </Link>
          }
        />
      </div>
    </section>
  );
}

/** The partner's own link: the form opens with the partner chosen. */
function CreatorLink({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${typeof window === "undefined" ? "" : window.location.origin}${path}`;
  return (
    <>
      <p className="linkbox w-full justify-center">{url.replace(/^https?:\/\//, "")}</p>
      <button type="button" className="btn btn-primary" onClick={() => void navigator.clipboard?.writeText(url).then(() => setCopied(true))}>
        <Icon name="copy" />
        {copied ? "Copied" : "Copy the link"}
      </button>
    </>
  );
}

function NothingYet({ data, link }: { data: Data; link: string | null }) {
  const named = `When an impact creator names you, it shows here${data.records ? "" : " and waits for your answer"}.`;
  return (
    <State icon="layers" title="No impact has come through you yet">
      {link ? <p>Impact creators pick your name when they tokenize. Send them this link.</p> : data.partner.state === "active" && <p>{named}</p>}
      {link && <CreatorLink path={link} />}
    </State>
  );
}

/** Opens the feedback form with the partner's name on the message. */
const Write = ({ name, className }: { name: string; className?: string }) => <FeedbackButton label="Write to Regen Bazaar" className={className} about={name} />;

/** "You asked for this on 2 Dec 2026" / "Lan Pham asked for this ..." / "Regen Bazaar decided this ...", then the reason. */
function whoWhen(data: Data): string {
  const c = data.partner.changed;
  if (!c) return "";
  const when = c.at ? ` on ${day(c.at)}` : "";
  if (!c.byPartner) return `Regen Bazaar decided this${when}.`;
  const mine = !!c.byWallet && c.byWallet === data.wallet;
  return `${mine ? "You" : (c.by ?? "An owner")} asked for this${when}.`;
}

function Overview({ data, impactsHref, onDone }: { data: Data; impactsHref: string; onDone: () => void }) {
  const { partner: p, sales, onSale } = data;
  const reason = p.changed?.reason;
  const note =
    p.state === "suspended" ? (
      <div className="note note-bad">
        <Icon name="alert" />
        <div>
          <b>Regen Bazaar stopped your sales{p.stoppedAt ? ` on ${day(p.stoppedAt)}` : ""}</b>
          {reason && <span className="pc-quote block">“{reason}”</span>}
          Nobody can buy your impacts until this is closed. Editions already bought stay with their buyers.
          <div className="mt-3">
            <Write name={p.name} className="btn btn-primary btn-sm" />
          </div>
        </div>
      </div>
    ) : p.state === "closed" ? (
      <div className="note">
        <Icon name="pause" />
        <div>
          <b>New impacts are paused</b>
          {whoWhen(data)} What is on sale goes on selling and paying you. Regen Bazaar opens new impacts again when you ask.
          {reason && <span className="pc-quote block">“{reason}”</span>}
          <div className="mt-3">
            <Write name={p.name} className="btn btn-secondary btn-sm" />
          </div>
        </div>
      </div>
    ) : p.state === "ended" ? (
      <div className="note">
        <Icon name="calendar" />
        <div>
          <b>{p.endedAt ? `This partnership ended on ${day(p.endedAt)}` : "This partnership has ended"}</b>
          {reason && <span className="pc-quote block">“{reason}”</span>}
          Your impacts stay on sale and still pay your wallet. No new impact can name you.
        </div>
      </div>
    ) : null;
  const foot = <OwnerMoves data={data} onDone={onDone} />;
  const asking = data.claims.filter((c) => c.state === "ask");
  // Nothing listed and nothing to answer: the creator link stays within reach.
  if (data.impacts.length === 0 && asking.length === 0) {
    return (
      <>
        {note}
        <EndAskNote data={data} onDone={onDone} />
        <div className="pc-cols">
          <div className="pc-col">
            <NothingYet data={data} link={data.inviteLink} />
            {foot}
          </div>
          <div className="pc-col">
            <Share data={data} />
            <PublicLink path={p.publicPath} />
          </div>
        </div>
      </>
    );
  }

  const totals = sales?.totals ?? [];
  return (
    <>
      {note}
      <EndAskNote data={data} onDone={onDone} />
      <div className="pc-cols">
        <div className="pc-col">
          <NeedsYou claims={asking} href={impactsHref} />
          <div className={totals.length > 1 ? "tiles many" : "tiles"}>
            <div className="tile">
              <Icon name="store" />
              <span className="num">{onSale}</span>
              <span className="label">{onSale === 1 ? "impact" : "impacts"} on sale</span>
            </div>
            <div className="tile">
              <Icon name="grid" />
              <span className="num">{sales ? sales.editions : "–"}</span>
              <span className="label">editions sold</span>
            </div>
            {(totals.length ? totals : [{ symbol: "USDC", amount: sales ? "0" : "–" }]).map((t) => (
              <div className="tile" key={t.symbol}>
                <Icon name="wallet" />
                <span className={four(t.amount).length > 6 ? "num long" : "num"}>{four(t.amount)}</span>
                <span className="label">{t.symbol} received</span>
              </div>
            ))}
          </div>
          <PublicLink path={p.publicPath} />
          {foot}
        </div>
        <div className="pc-col">
          <Share data={data} />
        </div>
      </div>
    </>
  );
}

function ImpactRow({ i }: { i: CabinetImpact }) {
  // Stopped by Regen Bazaar for this partner (the emergency stop), not one of the other pauses.
  const [label, cls, icon] = i.status === "paused" && i.why?.startsWith("Regen Bazaar stopped your sales") ? (["Sales stopped", "mark-bad", "lock"] as const) : STATUS[i.status];
  const got = i.received?.map((r) => `${four(r.amount)} ${r.symbol}`).join(", ");
  return (
    <li className="pi-r">
      <Emblem seed={i.submissionId} domain={i.domain} sdgs={i.sdgs} />
      <div className="t">
        <b>
          <Link href={`/submission/${i.submissionId}`}>{i.title}</Link>
        </b>
        <span className="label">{i.creator}</span>
        {i.record && <span className="label">{i.record}</span>}
      </div>
      <div className="s">
        <span className={`mark ${cls}`}>
          <Icon name={icon} className="ic-sm" />
          {label}
        </span>
        {i.why && <span className="label">{i.why}</span>}
      </div>
      <div className="m">
        <span>
          {i.proof && (
            <>
              <span className="lab">Proof </span>level {i.proof} of 4
            </>
          )}
        </span>
        <span>
          {i.sold !== null && (
            <>
              {i.sold} of {i.maxEditions}
              <span className="lab"> sold</span>
            </>
          )}
        </span>
        <span className="mono">
          {got && (
            <>
              {got}
              <span className="lab"> received</span>
            </>
          )}
        </span>
      </div>
    </li>
  );
}

function Impacts({ data, onAnswer }: { data: Data; onAnswer: (c: CabinetClaim) => void }) {
  const [show, setShow] = useState<"all" | "ask" | "sale" | "withdrawn">("all");
  const total = data.impacts.length + data.claims.length;
  if (total === 0) return <NothingYet data={data} link={null} />;
  const toAnswer = data.claims.filter((c) => c.state === "ask").length;
  const claims = show === "sale" || show === "withdrawn" ? [] : show === "ask" ? data.claims.filter((c) => c.state === "ask") : data.claims;
  const rows = show === "ask" ? [] : show === "sale" ? data.impacts.filter((i) => i.status === "sale") : show === "withdrawn" ? data.impacts.filter((i) => i.status === "withdrawn") : data.impacts;
  const chip = (key: typeof show, text: string) => (
    <button type="button" className="chip" aria-pressed={show === key} onClick={() => setShow(key)}>
      {text}
    </button>
  );
  return (
    <>
      {data.records && data.claims.length > 0 && (
        <p className="hint !mt-0">
          <Icon name="link" />
          <span>Your records answer for you: a validator reads each one before the impact is listed with you.</span>
        </p>
      )}
      <div className="chips flex-wrap" role="group" aria-label="Show">
        {chip("all", `All ${total}`)}
        {toAnswer > 0 && chip("ask", `Waiting for you ${toAnswer}`)}
        {data.onSale > 0 && chip("sale", `On sale ${data.onSale}`)}
        {data.withdrawn > 0 && chip("withdrawn", `Withdrawn ${data.withdrawn}`)}
      </div>
      {claims.length + rows.length === 0 ? (
        <State icon={show === "ask" ? "check" : "store"} title={show === "ask" ? "Nothing waits for you" : "Nothing is on sale now"}>
          {show === "ask" && <p>You answered about every impact.</p>}
          <button type="button" className="btn btn-secondary" onClick={() => setShow("all")}>
            Show all {total}
          </button>
        </State>
      ) : (
        <ul className="pi">
          <li className="pi-h" aria-hidden="true">
            <span />
            <span>Impact and who did it</span>
            <span>Where it is</span>
            <span>Proof</span>
            <span>Sold</span>
            <span>You received</span>
          </li>
          {claims.map((c) => (
            <ClaimRow key={c.submissionId} c={c} records={data.records} onAnswer={() => onAnswer(c)} />
          ))}
          {rows.map((i) => (
            <ImpactRow key={i.submissionId} i={i} />
          ))}
        </ul>
      )}
      <FalseRecord partnerId={data.partner.id} impacts={data.impacts.filter((i) => i.status !== "removed" && i.status !== "withdrawn")} />
    </>
  );
}

/** Fetch the file first: an expired session is refreshed, a failure is shown, and the browser saves it only on success. */
function SalesDownload({ partnerId }: { partnerId: string }) {
  const { refresh } = useCreatorSession();
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  async function download() {
    setState("busy");
    try {
      const r = await fetch(`/api/partner/${partnerId}/purchases`, { credentials: "same-origin", cache: "no-store" });
      if (r.status === 401) {
        setState("idle");
        return void (await refresh());
      }
      if (!r.ok) return setState("failed");
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "regen-bazaar-purchases.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setState("idle");
    } catch {
      setState("failed");
    }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className="textlink" disabled={state === "busy"} onClick={() => void download()}>
        <Icon name="download" />
        Download as a table
      </button>
      {state === "failed" && (
        <span role="alert" className="text-[0.9375rem] text-subtle">
          The file could not be made just now. Try again.
        </span>
      )}
    </span>
  );
}

function Sales({ data, impactsHref, retry }: { data: Data; impactsHref: string; retry: () => void }) {
  const { sales, partner: p } = data;
  if (!sales) {
    return (
      <Warn title="The list of sales cannot be read just now" text="Each purchase pays your wallet directly. This list is only a view of it." retry={retry}>
        {p.walletUrl && (
          <a className="textlink" href={p.walletUrl} target="_blank" rel="noopener noreferrer">
            <Icon name="out" />
            See the wallet on {p.walletExplorer ?? "the explorer"}
          </a>
        )}
      </Warn>
    );
  }
  if (sales.purchases.length === 0) {
    return (
      <div className="narrow">
        <State icon="wallet" title="No sale yet">
          <p>When someone buys an impact that came through you, your share arrives in your wallet in the same purchase. It is listed here.</p>
          <Link className="btn btn-primary" href={impactsHref}>
            See your impacts
          </Link>
        </State>
      </div>
    );
  }
  const bars = (c: (typeof sales.months)[number]) => (
    <div className="card pc-pad">
      <div className="pmon">
        {c.months.map((m) => (
          <div className="contents" key={m.month}>
            <span>{m.month}</span>
            <span className="bar" aria-hidden="true">
              <i style={{ width: `${m.part}%` }} />
            </span>
            <b>{four(m.amount)}</b>
          </div>
        ))}
      </div>
    </div>
  );
  const wallets = [...new Set(sales.purchases.map((x) => x.wallet))];
  return (
    <>
      {sales.months.length === 1 ? (
        <div className="pc-cols">
          <section className="sec">
            <h2>Received, {sales.months[0].symbol}</h2>
            {bars(sales.months[0])}
          </section>
          <section className="sec">
            <h2>In total</h2>
            <div className="card pc-pad">
              <p>
                <span className="num pc-total">{four(sales.months[0].total)}</span> {sales.months[0].symbol}
              </p>
              {wallets.map((w) => (
                <Wallet key={w} address={w} text="already in this wallet, nothing to withdraw" />
              ))}
            </div>
          </section>
        </div>
      ) : (
        <>
          <div className="pc-cols even">
            {sales.months.map((c) => (
              <section className="sec" key={c.symbol}>
                <h2>
                  {four(c.total)} {c.symbol}
                </h2>
                {bars(c)}
              </section>
            ))}
          </div>
          <p className="hint">
            <Icon name="wallet" />
            <span>Each coin is counted by itself. All of it is already in your {wallets.length === 1 ? "wallet" : "wallets"}.</span>
          </p>
        </>
      )}
      <section className="sec">
        <div className="pc-sechead">
          <h2>
            {sales.purchases.length} {sales.purchases.length === 1 ? "purchase" : "purchases"}
          </h2>
          <SalesDownload partnerId={data.partner.id} />
        </div>
        <ul className="card">
          {sales.purchases.map((x, i) => (
            <li className="ps-r" key={`${x.txUrl}-${i}`}>
              <span className="d">
                {day(x.date)}
                <span className="q">, {editionsWord(x.editions)}</span>
              </span>
              <div className="t">
                <b>{x.title}</b>
                <span className="label">to {short(x.wallet)}</span>
              </div>
              <span className="q2">{editionsWord(x.editions)}</span>
              <span className="amt">
                {four(x.amount)} {x.symbol}
              </span>
              {x.txUrl ? (
                <a className="textlink" href={x.txUrl} target="_blank" rel="noopener noreferrer">
                  <Icon name="out" />
                  Transaction
                </a>
              ) : (
                <span />
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Team({ data, onDone }: { data: Data; onDone: () => void }) {
  return (
    <div className="pc-cols even">
      <section className="sec">
        <h2>Team</h2>
        <TeamEdit data={data} onDone={onDone}>
        <div className="card pc-rows">
          {data.members.map((m) => (
            <Row
              key={m.id}
              right={<RemoveButton member={m} />}
              left={
                <span className="avatar" aria-hidden="true">
                  {m.name.slice(0, 1).toUpperCase()}
                </span>
              }
              title={m.wallet === data.wallet ? `${m.name}, you` : m.name}
              sub={
                <>
                  {m.role === "owner" ? "Owner" : "Member"}, <span className="mono">{short(m.wallet)}</span>
                </>
              }
            />
          ))}
        </div>
        </TeamEdit>
        {data.role === "owner" && <Write name={data.partner.name} className="textlink self-start" />}
      </section>
      <EmailPanel />
      <div className="pc-col">
        <section className="sec">
          <h2>Payout wallet</h2>
          <div className="card pc-pad">
            <Wallet address={data.partner.payoutAddress} text={walletLine(data)} />
            <WalletPanel data={data} onDone={onDone} />
          </div>
        </section>
        <SignedTerms data={data} />
      </div>
    </div>
  );
}
