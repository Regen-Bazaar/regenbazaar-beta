"use client";

// The partner cabinet: Overview, Impacts, Sales and payouts, Team and wallet. Everything comes from
// GET /api/partner/<id>, which answers only active members. The team can answer a creator's claim and report a
// false record; nothing else here changes anything.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Cabinet, CabinetImpact, ImpactStatus } from "../../lib/partner-cabinet";
import type { Membership, MemberRole } from "../../lib/partner-members";
import { CreatorSignIn, useCreatorSession } from "../my-impact/CreatorSignIn";
import { SplitBar } from "../impact/parts";
import { Emblem } from "../ui/Emblem";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { PartnerLogo } from "./PartnerBits";
import { AnswerSheet, ClaimRow, FalseRecord } from "./CabinetClaims";
import type { CabinetClaim } from "../../lib/partner-claims-list";
import "./partners.css";
import "./cabinet.css";

type Data = Cabinet & { wallet: string; role: MemberRole };
type Tab = "overview" | "impacts" | "sales" | "team";

const TABS: [Tab, string, IconName][] = [
  ["overview", "Overview", "grid"],
  ["impacts", "Impacts", "layers"],
  ["sales", "Sales", "wallet"],
  ["team", "Team and wallet", "users"],
];

const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const editionsWord = (n: number) => `${n} ${n === 1 ? "edition" : "editions"}`;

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
          <CreatorSignIn title="Sign in to see your partner page" text="Your impacts, your sales and your team." onSignedIn={() => void session.refresh()} />
          <Link href="/partners" className="textlink pc-start">
            <Icon name="plus" />
            Not a partner yet? Become one
          </Link>
        </div>
      </>
    );
  }
  if (failed && (!data || data.partner.id !== partnerId)) return <Unread what="Your partner page" retry={() => void (partnerId ? loadOne(partnerId) : loadList())} />;
  if (!mine) return <Loading />;
  if (mine.length === 0) return <NotMember wallet={session.wallet} signOut={() => void session.signOut()} />;
  if (!data || data.partner.id !== partnerId) return <Loading />;

  const p = data.partner;
  const waiting = p.state === "waiting";
  const [stateText, stateClass, stateIcon] = STATE[p.state];
  const toAnswer = data.claims.filter((c) => c.state === "ask").length;
  const href = (t: Tab, id = p.id) => `/partner?tab=${t}${mine.length > 1 ? `&p=${id}` : ""}`;

  return (
    <>
      <header className="pc-head">
        <PartnerLogo partner={p} />
        <div>
          <h1 className={p.name.length > 28 ? "long" : ""}>{p.name}</h1>
          <div className="pc-marks">
            <span className={`mark ${stateClass}`}>
              <Icon name={stateIcon} className="ic-sm" />
              {p.state === "ended" && p.endedAt ? `Ended ${day(p.endedAt)}` : stateText}
            </span>
            {data.role === "member" && (
              <span className="mark mark-q">
                <Icon name="user" className="ic-sm" />
                Member
              </span>
            )}
          </div>
        </div>
      </header>
      {mine.length > 1 && (
        <button type="button" className="namedbtn pc-switch" aria-haspopup="dialog" onClick={() => setSwitching(true)}>
          <Icon name="switch" />
          Switch partner
          <Icon name="down" />
        </button>
      )}
      {waiting && <Waiting data={data} />}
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

      {!waiting && current === "overview" && <Overview data={data} impactsHref={href("impacts")} />}
      {!waiting && current === "impacts" && <Impacts data={data} onAnswer={setAnswering} />}
      {!waiting && current === "sales" && <Sales data={data} impactsHref={href("impacts")} retry={() => void loadOne(p.id)} />}
      {!waiting && current === "team" && <Team data={data} signOut={() => void session.signOut()} />}

      <AnswerSheet claim={answering} partner={{ id: p.id, name: p.name, feeBps: p.feeBps }} wallet={data.wallet} onClose={() => setAnswering(null)} onDone={() => void loadOne(p.id)} />

      <Sheet open={switching} onClose={() => setSwitching(false)} title="Your partners">
        <div className="popt" role="radiogroup" aria-label="Your partners">
          {mine.map((m) => {
            const on = m.partnerId === p.id;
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

function Unread({ what, retry }: { what: string; retry: () => void }) {
  return (
    <div className="narrow" role="alert">
      <State icon="alert" title={`${what} cannot be read just now`}>
        <p>Nothing is lost. Try again in a minute.</p>
        <button type="button" className="btn btn-secondary" onClick={retry}>
          <Icon name="refresh" />
          Try again
        </button>
      </State>
    </div>
  );
}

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
    ["", "store", "Creators can name you", "After Regen Bazaar activates you"],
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
        {s && <SignedTerms signed={s} />}
      </div>
    </div>
  );
}

function SignedTerms({ signed }: { signed: NonNullable<Data["signed"]> }) {
  const [open, setOpen] = useState(false);
  const title = `Partner terms, version ${signed.termsVersion}`;
  return (
    <section className="sec">
      <h2>What was signed</h2>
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
          <Icon name="wallet" />
          With wallet {short(signed.wallet)}, {moment(signed.at)}
        </p>
        <p className="whitespace-pre-line">{signed.text}</p>
        <a className="textlink self-start" download="regen-bazaar-partner-terms.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(signed.text)}`}>
          <Icon name="download" />
          Download the full text
        </a>
      </Sheet>
    </section>
  );
}

/** What waits for the team: claims nobody answered. */
function NeedsYou({ count, href }: { count: number; href: string }) {
  if (!count) return null;
  return (
    <section className="sec">
      <h2>Needs you</h2>
      <div className="card pc-rows">
        <Row
          left={<Box icon="alert" />}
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
      <p className="linkbox">{url.replace(/^https?:\/\//, "")}</p>
      <button type="button" className="btn btn-secondary" onClick={() => void navigator.clipboard?.writeText(url).then(() => setCopied(true))}>
        <Icon name="copy" />
        {copied ? "Copied" : "Copy the link"}
      </button>
    </>
  );
}

const NothingYet = ({ link }: { link: string | null }) => (
  <State icon="layers" title="No impact has come through you yet">
    <p>{link ? "Creators pick your name when they tokenize. Send them this link." : "When an impact that came through you is verified, it shows here."}</p>
    {link && <CreatorLink path={link} />}
  </State>
);

function Overview({ data, impactsHref }: { data: Data; impactsHref: string }) {
  const { partner: p, sales, onSale } = data;
  const note =
    p.state === "suspended" ? (
      <div className="note note-bad">
        <Icon name="alert" />
        <div>
          <b>Regen Bazaar stopped your sales</b>
          Nobody can buy your impacts until this is closed. Editions already bought stay with their buyers.
        </div>
      </div>
    ) : p.state === "closed" ? (
      <div className="note">
        <Icon name="pause" />
        <div>
          <b>New impacts are paused</b>
          What is on sale goes on selling and paying you.
        </div>
      </div>
    ) : p.state === "ended" ? (
      <div className="note">
        <Icon name="calendar" />
        <div>
          <b>This partnership has ended</b>
          Your impacts stay on sale and still pay your wallet. No new impact can name you.
        </div>
      </div>
    ) : null;

  const toAnswer = data.claims.filter((c) => c.state === "ask").length;
  if (data.impacts.length === 0) {
    return (
      <>
        {note}
        <div className="pc-cols">
          <div className="pc-col">
            <NeedsYou count={toAnswer} href={impactsHref} />
            {!toAnswer && <NothingYet link={data.inviteLink} />}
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
      <div className="pc-cols">
        <div className="pc-col">
          <NeedsYou count={toAnswer} href={impactsHref} />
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
            {(totals.length ? totals : [{ symbol: "", amount: sales ? "0" : "–" }]).map((t) => (
              <div className="tile" key={t.symbol}>
                <Icon name="wallet" />
                <span className={t.amount.length > 6 ? "num long" : "num"}>{t.amount}</span>
                <span className="label">{t.symbol} received</span>
              </div>
            ))}
          </div>
          <PublicLink path={p.publicPath} />
        </div>
        <div className="pc-col">
          <Share data={data} />
        </div>
      </div>
    </>
  );
}

function ImpactRow({ i }: { i: CabinetImpact }) {
  const [label, cls, icon] = STATUS[i.status];
  const got = i.received?.map((r) => `${r.amount} ${r.symbol}`).join(", ");
  return (
    <li className="pi-r">
      <Emblem seed={i.submissionId} domain={i.domain} sdgs={i.sdgs} />
      <div className="t">
        <b>
          <Link href={`/submission/${i.submissionId}`}>{i.title}</Link>
        </b>
        <span className="label">{i.creator}</span>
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
  const [show, setShow] = useState<"all" | "ask" | "sale">("all");
  const total = data.impacts.length + data.claims.length;
  if (total === 0) return <NothingYet link={data.inviteLink} />;
  const toAnswer = data.claims.filter((c) => c.state === "ask").length;
  const claims = show === "sale" ? [] : show === "ask" ? data.claims.filter((c) => c.state === "ask") : data.claims;
  const rows = show === "ask" ? [] : show === "sale" ? data.impacts.filter((i) => i.status === "sale") : data.impacts;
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
        {chip("sale", `On sale ${data.onSale}`)}
      </div>
      {claims.length + rows.length === 0 ? (
        <State icon="store" title={show === "ask" ? "Nothing waits for you" : "Nothing is on sale now"}>
          <button type="button" className="btn btn-secondary" onClick={() => setShow("all")}>
            Show all {total}
          </button>
        </State>
      ) : (
        <ul className="pi">
          <li className="pi-h" aria-hidden="true">
            <span />
            <span>Impact and creator</span>
            <span>Where it is</span>
            <span>Proof</span>
            <span>Sold</span>
            <span>You received</span>
          </li>
          {claims.map((c) => (
            <ClaimRow key={c.submissionId} c={c} onAnswer={() => onAnswer(c)} />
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

function Sales({ data, impactsHref, retry }: { data: Data; impactsHref: string; retry: () => void }) {
  const { sales, partner: p } = data;
  if (!sales) {
    return (
      <div className="narrow">
        <State icon="alert" title="The list of sales cannot be read just now">
          <p>Each purchase pays your wallet directly. This list is only a view of it.</p>
          <button type="button" className="btn btn-secondary" onClick={retry}>
            <Icon name="refresh" />
            Try again
          </button>
          {p.walletUrl && (
            <a className="textlink" href={p.walletUrl} target="_blank" rel="noopener noreferrer">
              <Icon name="out" />
              See the wallet on the explorer
            </a>
          )}
        </State>
      </div>
    );
  }
  if (sales.purchases.length === 0) {
    return (
      <div className="narrow">
        <State icon="wallet" title="No sale yet">
          <p>When someone buys an impact that came through you, your share arrives in your wallet in the same purchase. It is listed here.</p>
          <Link className="btn btn-secondary" href={impactsHref}>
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
            <b>{m.amount}</b>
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
                <span className="num pc-total">{sales.months[0].total}</span> {sales.months[0].symbol}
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
                  {c.total} {c.symbol}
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
        <h2>
          {sales.purchases.length} {sales.purchases.length === 1 ? "purchase" : "purchases"}
        </h2>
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
                {x.amount} {x.symbol}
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

function Team({ data, signOut }: { data: Data; signOut: () => void }) {
  return (
    <div className="pc-cols even">
      <section className="sec">
        <h2>Team</h2>
        <div className="card pc-rows">
          {data.members.map((m) => (
            <Row
              key={m.id}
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
        <p className="hint">
          <Icon name="users" />
          <span>Regen Bazaar adds and removes people. Ask it when someone joins or leaves.</span>
        </p>
      </section>
      <div className="pc-col">
        <section className="sec">
          <h2>Payout wallet</h2>
          <div className="card pc-pad">
            <Wallet address={data.partner.payoutAddress} text="gets your share inside each purchase" />
          </div>
        </section>
        {data.signed && <SignedTerms signed={data.signed} />}
        <button type="button" className="textlink pc-start" onClick={signOut}>
          <Icon name="out" />
          Sign out
        </button>
      </div>
    </div>
  );
}
