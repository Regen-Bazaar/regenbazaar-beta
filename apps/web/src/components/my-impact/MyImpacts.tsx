"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { fmtPointsToGo } from "@rb/impact-engine";
import { canStore, loadDrafts, savedText, type Draft } from "../../lib/tokenize/draft";
import { periodText } from "../../lib/impact-facts";
import { Icon, type IconName } from "../ui/Icon";
import { Ring } from "../ui/Ring";
import { Emblem } from "../ui/Emblem";
import { Sheet } from "../ui/Sheet";
import { ErrorNote } from "../ErrorNote";
import { NextUp, badgeIcon } from "./MyImpact";
import { CreatorSignIn, useCreatorSession } from "./CreatorSignIn";
import { FeedbackButton } from "../feedback/FeedbackButton";
import { ShareLink } from "../profile/ShareLink";
import { PartnerLogo } from "../partners/PartnerBits";
import { useCreatorProgress } from "./creator-data";
import { areaIcon, areaName, fmtDate, plural } from "./data";
import type { CreatorImpactRow, TrackMark, TrackStep } from "../../lib/creator-screen";

type Row = Omit<CreatorImpactRow, "createdAt" | "notice" | "listing"> & {
  createdAt: string;
  notice: (Omit<NonNullable<CreatorImpactRow["notice"]>, "date"> & { date: string }) | null;
  listing: (Omit<NonNullable<CreatorImpactRow["listing"]>, "withdrawnAt" | "firstSaleAt"> & { withdrawnAt: string | null; firstSaleAt: string | null }) | null;
};

const STEPS: [TrackStep, string][] = [
  ["sent", "Sent"],
  ["checked", "Checked"],
  ["verified", "Verified"],
  ["sale", "On sale"],
  ["soldout", "Sold out"],
];

export function MyImpacts() {
  const session = useCreatorSession();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | "need" | "sale">("all");
  const progress = useCreatorProgress(session.wallet ?? undefined);
  const [drafts, setDrafts] = useState<Draft[]>([]);

  const load = useCallback(async () => {
    setError("");
    try {
      const r = await fetch("/api/my-impacts", { cache: "no-store" });
      if (r.status === 401) {
        await session.refresh();
        return;
      }
      if (!r.ok) throw new Error("Your impacts could not be read just now.");
      setRows(((await r.json()) as { impacts: Row[] }).impacts);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your impacts could not be read just now.");
    }
  }, [session]);

  useEffect(() => {
    if (session.wallet) void load();
  }, [session.wallet]); // eslint-disable-line react-hooks/exhaustive-deps -- reload only when the proven wallet changes

  useEffect(() => {
    try {
      if (canStore(window.localStorage)) setDrafts(loadDrafts(window.localStorage));
    } catch {
      setDrafts([]);
    }
  }, []);

  if (session.wallet === undefined) return <Skeleton />;
  if (!session.wallet) {
    return (
      <div className="mi-page">
        <CreatorSignIn title="Sign in with your payout wallet" text="You see the impacts that are paid to this wallet, their sales and their proof." onSignedIn={() => void session.refresh()} />
        <Link href="/tokenize" className="textlink">
          <Icon name="plus" />
          No impact yet? Tokenize the first one
        </Link>
      </div>
    );
  }
  if (error && !rows) {
    return (
      <div className="note note-bad mt-6 max-w-[640px]" role="alert">
        <Icon name="alert" />
        <div>
          <b>{error}</b>
          <button className="btn btn-secondary btn-sm mt-3" onClick={() => void load()}>
            <Icon name="refresh" />
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!rows) return <Skeleton />;

  const p = progress.data;
  const need = rows.filter((r) => r.notice?.kind === "asked" || r.notice?.kind === "review");
  const onSale = rows.filter((r) => r.listing && r.listing.active && !r.listing.withdrawn && r.track.soldout !== "done");
  const shown = filter === "need" ? need : filter === "sale" ? onSale : rows;
  const paid = sumPaid(rows);
  const started = p?.levels.filter((l) => l.level > 0) ?? [];

  return (
    <div className="mi-page">
      <p className="flex flex-wrap items-center gap-x-3 text-label text-subtle">
        Signed in as {short(session.wallet)}
        <button className="textlink" onClick={() => void session.signOut()}>
          Sign out
        </button>
      </p>
      <div className="mi-cols">
        <div className="mi-left">
          <div className="tiles">
            <div className="tile">
              <Icon name="wallet" />
              <span className="num">{paid.length ? paid[0].amount : "0"}</span>
              <span className="label">{paid.length ? `${paid[0].symbol} paid to you${paid.length > 1 ? `, +${paid.length - 1} more coins` : ""}` : "paid to you"}</span>
            </div>
            <div className="tile">
              <Icon name="shield" />
              <span className="num">{p?.verifiedImpacts ?? "…"}</span>
              <span className="label">verified impacts</span>
            </div>
            <div className="tile">
              <Icon name="users" />
              <span className="num">{p?.buyers ?? "…"}</span>
              <span className="label">buyers</span>
            </div>
          </div>

          {p && (
            <section className="sec">
              <h2>Levels</h2>
              <ul className="mi-rings">
                {started.map((l) => (
                  <li key={l.area} className="card mi-ring">
                    <Ring value={l.progress} level={l.level} icon={areaIcon(l.area)} label={`${areaName(l.area)} level ${l.level}`} />
                    <b>{areaName(l.area)}</b>
                    <span>{l.name}</span>
                    {l.toNext !== null && <span>{fmtPointsToGo(l.toNext)} points to go</span>}
                  </li>
                ))}
                {started.length < 6 && (
                  <li className="card mi-ring off">
                    <Ring value={0} icon="plus" label={`${6 - started.length} areas not started`} />
                    <b>{6 - started.length} more areas</b>
                    <span>not started</span>
                  </li>
                )}
              </ul>
              <p className="mi-hint">
                <Icon name="trophy" className="ic-sm" />A verified impact adds its score in each area, times its proof factor. Stronger proof counts more.
              </p>
              {p.nextUp && <NextUp l={p.nextUp} />}
            </section>
          )}

          {p && (
            <section className="sec">
              <h2>
                Badges <small>{p.badges.filter((b) => b.earned).length} of {p.badges.length}</small>
              </h2>
              <ul className="mi-badges">
                {[...p.badges.filter((b) => b.earned), ...p.badges.filter((b) => !b.earned)].slice(0, 10).map((b) => (
                  <li key={b.id}>
                    <Link href={`/portfolio/badges#${b.id}`} className="mi-badge">
                      <span className={`medal ${b.earned ? "" : "medal-off"}`}>
                        <Icon name={badgeIcon(b)} />
                      </span>
                      <span>{b.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <div className="mi-right">
          <Link href="/tokenize" className="btn btn-primary btn-block">
            <Icon name="plus" />
            Tokenize new impact
          </Link>
          {drafts.map((d) => (
            <div key={d.id} className="card mi-draft">
              <span className="medal medal-off">
                <Icon name="doc" />
              </span>
              <div className="min-w-0">
                <b>Draft: {d.form.title.trim() || "untitled"}</b>
                <span className="block text-label text-subtle">
                  step {d.step + 1} of 5, saved {savedText(d.savedAt)} on this device
                </span>
                <span className="bar mt-2">
                  <i style={{ width: `${Math.round(((d.step + 1) / 5) * 100)}%` }} />
                </span>
              </div>
              <Link href="/tokenize" className="btn btn-secondary btn-sm">
                Continue
              </Link>
            </div>
          ))}

          {rows.length === 0 ? (
            <div className="card state">
              <span className="medal medal-off">
                <Icon name="sprout" />
              </span>
              <b className="text-title font-medium">No impact is paid to {short(session.wallet)} yet</b>
              <p className="text-muted">Impacts you send for verification with this wallet as the payout wallet appear here, with their sales and their proof.</p>
            </div>
          ) : (
            <>
              <div className="chips" role="tablist" aria-label="Which impacts">
                <button className={`chip ${filter === "all" ? "chip-on" : ""}`} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
                  All {rows.length}
                </button>
                {need.length > 0 && (
                  <button className={`chip ${filter === "need" ? "chip-on" : ""}`} aria-pressed={filter === "need"} onClick={() => setFilter("need")}>
                    <Icon name="alert" className="ic-sm" />
                    Need you {need.length}
                  </button>
                )}
                <button className={`chip ${filter === "sale" ? "chip-on" : ""}`} aria-pressed={filter === "sale"} onClick={() => setFilter("sale")}>
                  On sale {onSale.length}
                </button>
              </div>
              <ul className="flex flex-col gap-4">
                {shown.map((r) => (
                  <li key={r.submissionId}>
                    <ImpactCard r={r} onChange={() => void load()} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

function sumPaid(rows: Row[]): { amount: string; symbol: string }[] {
  const by = new Map<string, number>();
  for (const r of rows) for (const p of r.listing?.paid ?? []) by.set(p.symbol, (by.get(p.symbol) ?? 0) + Number(p.amount.replace(/,/g, "")));
  return [...by]
    .sort((a, b) => b[1] - a[1])
    .map(([symbol, n]) => ({ symbol, amount: n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }));
}

const MARK_ICON: Record<TrackMark, IconName | null> = { done: "check", now: null, warn: "alert", bad: "x", todo: null };

function Track({ track }: { track: Row["track"] }) {
  return (
    <ol className="mi-track" aria-label="Where this impact is">
      {STEPS.map(([k, label]) => {
        const m = track[k];
        const ic = MARK_ICON[m];
        return (
          <li key={k} className={m}>
            <span className="dot" aria-hidden="true">
              {ic ? <Icon name={ic} className="ic-sm" /> : m === "now" ? <i /> : null}
            </span>
            <span>
              {label}
              <span className="sr-only">: {m === "done" ? "done" : m === "now" ? "now" : m === "warn" ? "needs you" : m === "bad" ? "not passed" : "not yet"}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ImpactCard({ r, onChange }: { r: Row; onChange: () => void }) {
  const l = r.listing;
  const period = periodText(r.context);
  const [ask, setAsk] = useState<"stop" | "resume" | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const soldOut = !!l && l.sold >= l.maxEditions;
  const pct = l ? Math.min(100, Math.round((l.sold / l.maxEditions) * 100)) : 0;

  async function act(action: "stop" | "resume") {
    if (!l) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/listings/${l.id}/sales`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      const b = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(b.error ?? "That did not work. Try again.");
      setAsk(null);
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card mi-imp">
      <div className="mi-open-head">
        <Emblem seed={r.submissionId} domain={r.domain} sdgs={r.sdgs} muted={!!l?.withdrawn} className="w-16" />
        <div className="min-w-0">
          <Link href={`/submission/${r.submissionId}`} className="mi-open-title">
            {r.title}
          </Link>
          <span className="flex items-center gap-1.5 text-label text-subtle">
            <Icon name="calendar" className="ic-sm" />
            {[period, `sent ${fmtDate(r.createdAt)}`, l?.network].filter(Boolean).join(" · ")}
          </span>
        </div>
      </div>
      <Track track={r.track} />

      {r.partner && (
        <div className={`pline ${r.partner.tone ? `pline-${r.partner.tone}` : ""}`}>
          <PartnerLogo partner={r.partner} />
          <div>
            <b>{r.partner.title}</b>
            <span className="label">{r.partner.text}</span>
          </div>
        </div>
      )}

      {r.notice?.kind === "asked" && (
        <div className="note">
          <Icon name="alert" />
          <div>
            <b>The validator asks for more proof</b>
            {r.notice.text && <p className="quote mt-2">“{r.notice.text}”</p>}
            <p className="mt-2 text-label text-subtle">Add the proof to the report and send it again: you sign it with your payout wallet, and it goes back to the validator.</p>
          </div>
        </div>
      )}
      {r.notice?.kind === "rejected" && (
        <div className="note note-bad">
          <Icon name="x" />
          <div>
            <b>Not verified, {fmtDate(r.notice.date)}</b>
            {r.notice.text && <p className="quote mt-2">“{r.notice.text}”</p>}
          </div>
        </div>
      )}
      {r.canResubmit && (
        <Link href={`/tokenize?edit=${r.submissionId}`} className="btn btn-secondary btn-block">
          <Icon name="text" />
          {r.notice?.kind === "asked" ? "Add proof and send again" : "Edit and send again"}
        </Link>
      )}
      {r.notice?.kind === "review" && (
        <div className="note">
          <Icon name="alert" />
          <div>
            <b>A validator asked for a review of this impact</b>
            <p className="mt-1">Sales are paused until an admin decides.</p>
            {r.notice.text && <p className="quote mt-2">“{r.notice.text}”</p>}
          </div>
        </div>
      )}
      {r.track.checked === "now" && !r.notice && <p className="text-muted">A validator is checking your proof. Usually 2 days.</p>}

      {l && (
        <>
          {l.withdrawn ? (
            <div className="note note-bad">
              <Icon name="x" />
              <div>
                <b>Withdrawn{l.withdrawnAt ? ` on ${fmtDate(l.withdrawnAt)}` : ""}</b>
                {l.withdrawnReason && <p className="quote mt-2">“{l.withdrawnReason}”</p>}
              </div>
            </div>
          ) : null}
          <div>
            <span className="text-label text-subtle">Paid to your wallet</span>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <span className="num">
                {l.paid[0]?.amount ?? "0.00"} <small className="font-serif text-meta text-subtle">{l.paid[0]?.symbol ?? ""}</small>
              </span>
              <span className="text-muted">
                {l.sold} of {l.maxEditions} sold
              </span>
            </div>
            {l.paid.slice(1).map((p) => (
              <span key={p.symbol} className="block text-label text-subtle">
                and {p.amount} {p.symbol}
              </span>
            ))}
            <span className="bar mt-2" role="progressbar" aria-valuemin={0} aria-valuemax={l.maxEditions} aria-valuenow={l.sold} aria-label={`${l.sold} of ${l.maxEditions} sold`}>
              <i style={{ width: `${pct}%` }} />
            </span>
          </div>
          {l.limit?.limited && (
            <p className="text-muted">
              {l.limit.cap} of {l.limit.of} editions are on sale now. The rest open when a validator confirms proof level 2, or 30 days after the first sale.
            </p>
          )}
          {soldOut ? (
            <div className="note note-ok">
              <Icon name="check" />
              <div>
                <b>Sold out to {plural(l.buyers, "buyer")}</b>
                <span className="block">Badge: Sold out. It stays on your public page.</span>
              </div>
            </div>
          ) : !l.withdrawn && l.sold === 0 && l.active ? (
            <p className="text-muted">On sale, no buyer yet.</p>
          ) : null}
          {!l.active && !l.withdrawn && !r.notice && (
            <div className="note">
              <Icon name="pause" />
              <div>
                <b>{l.pausedByCreator ? "You stopped sales" : "Sales are paused by Regen Bazaar"}</b>
                <span className="block">
                  {l.pausedByCreator ? (
                    "Nobody can buy until you resume. Bought editions and points are untouched."
                  ) : (
                    <FeedbackButton label="Ask the team why" icon={null} />
                  )}
                </span>
              </div>
            </div>
          )}
          {!l.withdrawn && (
            <div className="flex justify-center">
              <ShareLink title="Impact on Regen Bazaar" path={`/submission/${r.submissionId}`} label="Share this impact" />
            </div>
          )}
          {l.canResume ? (
            <button className="btn btn-primary btn-block" onClick={() => setAsk("resume")}>
              <Icon name="refresh" />
              Resume sales
            </button>
          ) : l.canStop ? (
            <button className="textlink self-center" onClick={() => setAsk("stop")}>
              <Icon name="pause" />
              Stop sales
            </button>
          ) : null}
          {err && !ask && <ErrorNote text={err} className="text-danger" />}
          <FeedbackButton label="Not your impact? Tell the team" icon={null} className="inline-flex min-h-11 items-center self-start text-label text-subtle underline underline-offset-4" />
          <Sheet open={ask !== null} onClose={() => setAsk(null)} title={ask === "resume" ? "Resume sales?" : "Stop sales?"}>
            <div className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-3">
              <Emblem seed={r.submissionId} domain={r.domain} sdgs={r.sdgs} />
              <div>
                <b className="block font-medium leading-tight">{r.title}</b>
                <span className="text-label text-subtle">
                  {l.sold} of {l.maxEditions} editions bought by {plural(l.buyers, "buyer")}
                </span>
              </div>
            </div>
            <ul className="card mi-facts">
              {(ask === "resume"
                ? [
                    ["store", "Anyone can buy again"],
                    ["trophy", "Points and badges are untouched"],
                    ["clock", "Resuming is written in the log"],
                  ]
                : [
                    ["store", "New purchases stop within minutes; one already started can still finish within the hour"],
                    ["users", `The ${l.sold} bought editions stay as they are`],
                    ["trophy", "Your points and the buyers' points do not change"],
                    ["clock", "Stopping and resuming are written in the log"],
                  ]
              ).map(([ic, t]) => (
                <li key={t}>
                  <Icon name={ic as IconName} />
                  {t}
                </li>
              ))}
            </ul>
            <button className="btn btn-primary btn-block" disabled={busy} onClick={() => void act(ask ?? "stop")}>
              <Icon name={ask === "resume" ? "refresh" : "pause"} />
              {busy ? "Saving…" : ask === "resume" ? "Resume sales" : "Stop sales"}
            </button>
            <button className="textlink self-center" onClick={() => setAsk(null)}>
              {ask === "resume" ? "Keep it stopped" : "Keep it on sale"}
            </button>
            {err && <ErrorNote text={err} className="text-danger" />}
          </Sheet>
        </>
      )}
    </article>
  );
}

function Skeleton() {
  return (
    <div className="mi-page" aria-busy="true" aria-label="Reading your impacts">
      <div className="tiles max-w-[640px]">
        {[0, 1, 2].map((i) => (
          <span key={i} className="skel h-[104px]" />
        ))}
      </div>
      <span className="skel h-[220px] max-w-[640px]" />
    </div>
  );
}
