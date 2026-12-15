"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ErrorNote } from "../../components/ErrorNote";
import { ValidatorBar, sharedHeaders, useValidatorMe } from "../../components/ValidatorBar";
import { Emblem } from "../../components/ui/Emblem";
import { Icon } from "../../components/ui/Icon";
import { EmptyCard, Marks, SkeletonRows, ageText, areaName, dateTime, netName, shortDate } from "../../components/verify/parts";
import { fmt } from "../../lib/impact-view";
import { historyText, type CreatorHistorySummary, type Mark } from "../../lib/review-marks";
import { bpsToPercent } from "../../lib/partner-share";
import { DecideWithdrawSheet } from "../../components/verify/Withdraw";
import type { WithdrawListing, WithdrawView } from "../../lib/withdrawal-view";

type Row = {
  id: string;
  title: string;
  createdAt: string;
  sentAt?: string;
  sentAgain?: boolean;
  status: string;
  chainId: number | null;
  domain: string | null;
  methodologyVersion: string | null;
  domainScores: unknown;
  ivValue: string | null;
  tablesVersion: string | null;
  proofLevel: string | null;
  sdgs?: number[];
  org: { name: string; wallet: string; verified: boolean } | null;
  history: CreatorHistorySummary;
  marks: Mark[];
  priceFromUsd: number | null;
  priceToUsd: number | null;
  openedBy: string | null;
  openedAt: string | null;
  proofStatus: string;
  decision: { decision: string; at: string; by: string | null } | null;
  listing?: { tokenId: string; partnerFeeBps: number | null; withdrawn: boolean } | null;
};

// Release 1 of the workspace has two tabs only; the later tabs arrive with workspace releases 3 and 5.
type Tab = "waiting" | "decided" | "withdrawals";
type Sort = "oldest" | "newest" | "value";
type DecidedFilter = "all" | "verified" | "rejected";

// The time an impact entered the queue: the creator's resend after a rejection counts as a new send.
const sentOf = (r: Row) => r.sentAt ?? r.createdAt;
const sentText = (r: Row) => `${r.sentAgain ? "Sent again " : ""}${shortDate(sentOf(r))}`;
const creatorLine = (r: Row) => `${r.org?.name ?? "unknown impact creator"}${r.org && !r.org.verified ? " (not verified)" : ""}, ${historyText(r.history)}`;
const ivText = (r: Row) => `${areaName(r.domain)}, IV ${fmt(Number(r.ivValue ?? 0))}${r.methodologyVersion === "v0.2" ? "" : " (earlier method)"}`;
const levelNumber = (p: string | null) => (p && /^P[1-4]$/.test(p) ? p.slice(1) : null);

function decisionMark(r: Row) {
  const d = r.decision?.decision;
  if (d === "approve" || r.status === "verified" || r.status === "tokenized") {
    const n = levelNumber(r.proofLevel);
    return (
      <span className="mark">
        <Icon name="check" />
        {n ? `verified at level ${n}` : "verified"}
      </span>
    );
  }
  if (r.status === "rejected")
    return (
      <span className="mark mark-bad">
        <Icon name="x" />
        rejected
      </span>
    );
  return <span className="mark mark-warn">{r.status.replace(/_/g, " ")}</span>;
}

function statusNow(r: Row): string {
  if (r.listing) {
    if (r.listing.withdrawn) return `tRWI #${r.listing.tokenId}, withdrawn`;
    return `tRWI #${r.listing.tokenId}${r.listing.partnerFeeBps ? `, partner ${bpsToPercent(r.listing.partnerFeeBps)}` : ""}`;
  }
  if (r.status === "verified") return "verified, not listed";
  return "not listed";
}

export default function Verify() {
  const me = useValidatorMe();
  const [tab, setTab] = useState<Tab>("waiting");
  const [scope, setScope] = useState<"all" | "mine">("all");
  const [filter, setFilter] = useState<DecidedFilter>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("oldest");
  const [rows, setRows] = useState<Row[]>([]);
  const [waitingCount, setWaitingCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [unlockTick, setUnlockTick] = useState(0);
  // Open withdrawal requests: counted on every visit, so an admin sees there is something to decide.
  const [asked, setAsked] = useState<WithdrawView[] | null>(null);
  const [askedFailed, setAskedFailed] = useState(false);
  // The sheet keeps its request after closing, so each request has a sheet of its own (see `key` below).
  const [pickedId, setPickedId] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);
  const picked = sheetOpen ? (asked?.find((v) => v.request!.id === pickedId) ?? null) : null;

  const loadAsked = useCallback(async () => {
    const res = await fetch("/api/withdrawals", { headers: sharedHeaders() }).catch(() => null);
    setAskedFailed(!res?.ok);
    if (res?.ok) setAsked(((await res.json()) as { open: WithdrawView[] }).open);
  }, [unlockTick]);
  useEffect(() => {
    void loadAsked();
  }, [loadAsked]);
  const decided = (decision: "approve" | "reject", l: WithdrawListing) => {
    const text = decision === "approve" ? `${l.title} is withdrawn.` : `Declined: ${l.title} stays listed${l.pausedByCreator || !l.pausedByRequestAt ? "" : " and is on sale again"}.`;
    setOutcome({ ok: true, text });
    void loadAsked();
  };

  const load = useCallback(async () => {
    if (tab === "withdrawals") return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/review/queue?tab=${tab}&scope=${scope}`, { headers: sharedHeaders() });
      setStatus(res.status);
      if (res.ok) {
        const list = ((await res.json()) as { rows: Row[] }).rows;
        setRows(list);
        if (tab === "waiting") setWaitingCount(list.length);
      } else {
        setRows([]);
        if (res.status !== 401) setError("Could not load the list.");
      }
    } catch {
      setError("Could not load the list. Check the connection.");
    }
    setLoading(false);
  }, [tab, scope, unlockTick]);
  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => {
    let r = [...rows];
    if (tab === "decided") {
      if (filter === "verified") r = r.filter((x) => x.status === "verified" || x.status === "tokenized");
      if (filter === "rejected") r = r.filter((x) => x.status === "rejected");
      const q = search.trim().toLowerCase();
      if (q) r = r.filter((x) => x.title.toLowerCase().includes(q) || (x.org?.name ?? "").toLowerCase().includes(q));
      return r;
    }
    if (sort === "newest") r.sort((a, b) => +new Date(sentOf(b)) - +new Date(sentOf(a)));
    else if (sort === "value") r.sort((a, b) => Number(b.ivValue ?? 0) - Number(a.ivValue ?? 0));
    else r.sort((a, b) => +new Date(sentOf(a)) - +new Date(sentOf(b)));
    return r;
  }, [rows, sort, tab, filter, search]);

  const denied = status === 401;
  return (
    <main className="page-wrap py-8 md:py-12">
      <div className="vf-head">
        <h1>Verification</h1>
      </div>
      <ValidatorBar me={me} current="queue" />
      {denied && me.ready && me.mode === "shared" && (
        <form
          className="mt-8 flex max-w-[560px] gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const t = (new FormData(e.currentTarget).get("token") as string) ?? "";
            try {
              sessionStorage.setItem("rb_admin_token", t);
            } catch {}
            setUnlockTick((n) => n + 1);
          }}
        >
          <input name="token" type="password" placeholder="Validator access code" className="field min-w-0 flex-1" />
          <button className="btn btn-secondary btn-sm">Unlock</button>
        </form>
      )}

      {!denied && (
        <>
          <div className="chips mt-6" role="tablist" aria-label="Which impacts">
            <button role="tab" aria-selected={tab === "waiting"} className={`chip ${tab === "waiting" ? "chip-tab-on" : ""}`} onClick={() => setTab("waiting")}>
              Waiting{waitingCount !== null ? <b className="ml-1">{waitingCount}</b> : null}
            </button>
            <button role="tab" aria-selected={tab === "decided"} className={`chip ${tab === "decided" ? "chip-tab-on" : ""}`} onClick={() => setTab("decided")}>
              Decided
            </button>
            <button role="tab" aria-selected={tab === "withdrawals"} className={`chip ${tab === "withdrawals" ? "chip-tab-on" : ""}`} onClick={() => (setTab("withdrawals"), void loadAsked())}>
              Withdrawals{asked?.length ? <b className="ml-1">{asked.length}</b> : null}
            </button>
          </div>

          {tab === "decided" && (
            <div className="vf-filters">
              {(
                [
                  ["all", "All decisions", null],
                  ["verified", "Verified", "check"],
                  ["rejected", "Rejected", "x"],
                ] as const
              ).map(([k, label, icon]) => (
                <button key={k} className="chip" aria-pressed={filter === k && scope === "all"} onClick={() => (setFilter(k), setScope("all"))}>
                  {icon && <Icon name={icon} />}
                  {label}
                </button>
              ))}
              <button className="chip" aria-pressed={scope === "mine"} onClick={() => (setScope(scope === "mine" ? "all" : "mine"), setFilter("all"))}>
                <Icon name="user" />
                Mine
              </button>
              <label className="vf-search">
                <Icon name="search" />
                <span className="sr-only">Impact or name</span>
                <input className="field" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Impact or name" maxLength={80} />
              </label>
            </div>
          )}
          {tab === "waiting" && rows.length > 1 && (
            <div className="vf-filters" role="group" aria-label="Order">
              {(
                [
                  ["oldest", "Oldest first"],
                  ["newest", "Newest first"],
                  ["value", "Largest first"],
                ] as const
              ).map(([k, label]) => (
                <button key={k} className="chip" aria-pressed={sort === k} onClick={() => setSort(k)}>
                  {label}
                </button>
              ))}
            </div>
          )}

          {tab === "withdrawals" && (
            <>
              {outcome && !picked && (
                <div className={`note mt-5 ${outcome.ok ? "note-ok" : "note-bad"}`} role="status">
                  <Icon name={outcome.ok ? "check" : "alert"} />
                  <div>{outcome.text}</div>
                </div>
              )}
              {askedFailed ? (
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <ErrorNote text="Could not load the requests." className="text-danger" />
                  <button className="btn btn-secondary btn-sm" onClick={() => void loadAsked()}>
                    <Icon name="refresh" />
                    Try again
                  </button>
                </div>
              ) : asked === null ? (
                <div className="mt-5">
                  <SkeletonRows />
                </div>
              ) : asked.length === 0 ? (
                <EmptyCard icon="check" title="No withdrawal requests">
                  A validator can ask to withdraw a listed impact from its review page. Open requests wait here for an admin.
                </EmptyCard>
              ) : (
                <div className="card vf-table">
                  {asked.map((v) => (
                    <button key={v.request!.id} type="button" className="vf-row w-full text-left hover:bg-raised" onClick={() => (setOutcome(null), setPickedId(v.request!.id), setSheetOpen(true))}>
                      <Emblem seed={v.listing.submissionId} domain={v.listing.domain} sdgs={v.listing.sdgs} />
                      <span className="min-w-0">
                        <span className="vf-title block">{v.listing.title}</span>
                        <span className="vf-sub block">
                          Asked by {v.request!.askedBy}, {dateTime(v.request!.askedAt)}. {v.listing.network}
                        </span>
                        <span className="vf-sub line-clamp-2">{v.request!.reason}</span>
                        <span className="vf-marks">
                          <span className="mark mark-warn">
                            <Icon name={v.request!.status === "approving" ? "alert" : "pause"} />
                            {v.request!.status === "approving" ? "withdrawal not finished" : v.listing.pausedByRequestAt ? "sales paused" : "not on sale"}
                          </span>
                        </span>
                      </span>
                      <Icon name="chev" className="self-center text-subtle" />
                    </button>
                  ))}
                </div>
              )}
              <DecideWithdrawSheet
                key={pickedId}
                view={picked}
                me={me}
                onClose={() => setSheetOpen(false)}
                onDone={decided}
                onFail={(text) => (setOutcome({ ok: false, text }), void loadAsked())}
                reviewLink
              />
            </>
          )}

          {tab !== "withdrawals" && error && (
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <ErrorNote text={error} className="text-danger" />
              <button className="btn btn-secondary btn-sm" onClick={() => void load()}>
                <Icon name="refresh" />
                Try again
              </button>
            </div>
          )}

          {tab === "withdrawals" ? null : loading ? (
            <div className="mt-5">
              <SkeletonRows />
            </div>
          ) : error ? null : shown.length === 0 ? (
            tab === "waiting" ? (
              <EmptyCard
                icon="check"
                title="Nothing is waiting"
                action={
                  <button className="btn btn-secondary" onClick={() => setTab("decided")}>
                    <Icon name="clock" />
                    See decided impacts
                  </button>
                }
              >
                Every impact sent so far has a decision. New ones appear here as impact creators send them.
              </EmptyCard>
            ) : (
              <EmptyCard icon="search" title="No decisions in this list">
                {search || filter !== "all" || scope === "mine" ? "Nothing fits these filters." : "Decisions appear here once an impact is verified or rejected."}
              </EmptyCard>
            )
          ) : tab === "waiting" ? (
            <div className="card vf-table vf-cards">
              <div className="vf-thead vf-q" aria-hidden="true">
                <span />
                <span>Impact and who did it</span>
                <span>Things to look at</span>
                <span>Area, network</span>
                <span>Sent</span>
                <span>Review</span>
              </div>
              {shown.map((r) => (
                <Link key={r.id} href={`/verify/${r.id}`} className="vf-row vf-q">
                  <Emblem seed={r.id} domain={r.domain} sdgs={r.sdgs ?? []} />
                  <div className="min-w-0">
                    <div className="vf-title">{r.title}</div>
                    <div className="vf-sub">{creatorLine(r)}</div>
                    <div className="vf-phone">
                      <Marks marks={r.marks} checking={r.proofStatus === "running"} />
                      <div className="vf-sub mt-2">
                        {ivText(r)}, {netName(r.chainId)}. {sentText(r)}, {ageText(sentOf(r))}
                        {r.openedBy ? `, open by ${r.openedBy}` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="vf-cell-wide">
                    <Marks marks={r.marks} checking={r.proofStatus === "running"} />
                  </div>
                  <div className="vf-cell-wide">
                    {ivText(r)}
                    <br />
                    {netName(r.chainId)}
                  </div>
                  <div className="vf-cell-wide">
                    {sentText(r)}
                    <br />
                    {ageText(sentOf(r))}
                  </div>
                  <div className="vf-cell-wide">
                    {r.openedBy ? (
                      <span>
                        open by {r.openedBy}
                        {r.openedAt ? <span className="block text-sm text-subtle">{ageText(r.openedAt)}</span> : null}
                      </span>
                    ) : (
                      <span className="btn btn-secondary btn-sm">Open</span>
                    )}
                  </div>
                  <Icon name="chev" className="vf-chev" />
                </Link>
              ))}
            </div>
          ) : (
            <div className="card vf-table vf-cards">
              <div className="vf-thead vf-d" aria-hidden="true">
                <span />
                <span>Impact and who did it</span>
                <span>Decision</span>
                <span>By</span>
                <span>When</span>
                <span>Status now</span>
              </div>
              {shown.map((r) => (
                <Link key={r.id} href={`/verify/${r.id}`} className="vf-row vf-d">
                  <Emblem seed={r.id} domain={r.domain} sdgs={r.sdgs ?? []} muted={!!r.listing?.withdrawn} />
                  <div className="min-w-0">
                    <div className="vf-title">{r.title}</div>
                    <div className="vf-sub">{r.org?.name ?? "unknown impact creator"}</div>
                    <div className="vf-phone">
                      <div className="vf-marks">{decisionMark(r)}</div>
                      <div className="vf-sub mt-2">
                        {r.decision?.by ?? "shared access code"}
                        {r.decision ? `, ${dateTime(r.decision.at)}` : ""}. {statusNow(r)}
                      </div>
                    </div>
                  </div>
                  <div className="vf-cell-wide">
                    <div className="vf-marks">{decisionMark(r)}</div>
                  </div>
                  <div className="vf-cell-wide">{r.decision?.by ?? "shared access code"}</div>
                  <div className="vf-cell-wide">{r.decision ? dateTime(r.decision.at) : ""}</div>
                  <div className="vf-cell-wide">{statusNow(r)}</div>
                  <Icon name="chev" className="vf-chev" />
                </Link>
              ))}
            </div>
          )}
        </>
      )}
    </main>
  );
}
