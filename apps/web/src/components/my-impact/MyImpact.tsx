"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { fmtPointsToGo, monthIndex, type AreaLevel } from "@rb/impact-engine";
import { NO_WALLET_HINT } from "../../lib/wallet";
import { useConnectWallet } from "../useConnectWallet";
import { Icon, type IconName } from "../ui/Icon";
import { Ring } from "../ui/Ring";
import { Emblem } from "../ui/Emblem";
import { ErrorNote } from "../ErrorNote";
import { RetireCard } from "./RetireCard";
import { useNetwork } from "../NetworkProvider";
import { ShareImpact } from "../profile/ShareImpact";
import { areaIcon, areaName, fmtAmount, fmtDate, plural, unitIcon, updatedAgo, type CollectionItem, type Dated, type MyImpactData } from "./data";
import type { Badge } from "@rb/impact-engine";

const AREAS = ["environment", "animal_welfare", "education", "poverty", "social", "health"] as const;

export function useMyImpact(wallet: string | undefined) {
  const [data, setData] = useState<MyImpactData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!wallet) return;
    setLoading(true);
    setError("");
    try {
      const r = await fetch(`/api/my-impact?wallet=${encodeURIComponent(wallet)}`, { cache: "no-store" });
      if (!r.ok) throw new Error(r.status === 429 ? "Too many requests. Try again in a minute." : "Your impact could not be read just now.");
      setData((await r.json()) as MyImpactData);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your impact could not be read just now.");
    } finally {
      setLoading(false);
    }
  }, [wallet]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);
  return { data, error, loading, reload: load };
}

export function MyImpact() {
  const siteChainId = useNetwork().chain.id;
  const { address, isConnected } = useAccount();
  const { connectAny, isPending } = useConnectWallet();
  const [hint, setHint] = useState("");
  const { data, error, reload } = useMyImpact(isConnected ? address : undefined);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  if (!isConnected) {
    return (
      <div className="mi-page">
        <div className="mi-left">
          <div className="card mi-lead">
            <span className="medal medal-off">
              <Icon name="seal" />
            </span>
            <div>
              <b>One edition opens your first area</b>
              <span>and brings the First impact badge.</span>
            </div>
          </div>
          <button className="btn btn-primary btn-block" disabled={isPending} onClick={() => connectAny() || setHint(NO_WALLET_HINT)}>
            <Icon name="wallet" />
            {isPending ? "Confirm in your wallet…" : "Connect wallet"}
          </button>
          {hint && <ErrorNote text={hint} className="text-muted" />}
          <Link href="/marketplace" className="textlink self-center">
            <Icon name="store" />
            See the marketplace
          </Link>
          <section className="sec">
            <h2>
              Levels <small>six areas to open</small>
            </h2>
            <Levels levels={null} />
          </section>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="note note-bad mt-6 max-w-[640px]" role="alert">
        <Icon name="alert" />
        <div>
          <b>{error}</b>
          <button className="btn btn-secondary btn-sm mt-3" onClick={() => void reload()}>
            <Icon name="refresh" />
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!data) return <MyImpactSkeleton />;

  const items = data.collection;
  // Pieces still held first, then retired ones, then withdrawn.
  const counted = items.filter((i) => !i.own).sort((a, b) => Number(a.withdrawn) - Number(b.withdrawn) || Number(b.editionsHeld > 0) - Number(a.editionsHeld > 0));
  const withdrawn = counted.filter((i) => i.withdrawn);
  // Opened by default: a piece still held on the network the site shows (it can be retired from here), else any held piece.
  const held = counted.filter((i) => !i.withdrawn && i.editionsHeld > 0);
  const opened = counted.find((i) => key(i) === open) ?? held.find((i) => i.chainId === siteChainId) ?? held[0] ?? null;
  const ago = updatedAgo(data.updatedAt);

  if (counted.length === 0) {
    return (
      <div className="mi-page">
        <div className="mi-left">
          <div className="card mi-lead">
            <span className="medal medal-off">
              <Icon name="seal" />
            </span>
            <div>
              <b>Nothing here yet for {short(data.wallet)}</b>
              <span>One edition opens your first area and brings the First impact badge.</span>
            </div>
          </div>
          <Link href="/marketplace" className="btn btn-primary btn-block">
            <Icon name="store" />
            See the marketplace
          </Link>
          {ago && <p className="text-label text-subtle">Purchases appear here within 2 minutes; {ago}.</p>}
          <section className="sec">
            <h2>
              Levels <small>six areas to open</small>
            </h2>
            <Levels levels={data.levels} />
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="mi-page">
      {withdrawn.map((w) => (
        <WithdrawnNote key={key(w)} item={w} />
      ))}
      <div className="mi-cols">
        <div className="mi-left">
          {data.units.length > 0 && (
            <div className="tiles">
              {data.units.slice(0, 3).map((u) => (
                <div key={u.actionType} className="tile">
                  <Icon name={unitIcon(u)} />
                  <span className="num">{fmtAmount(u.amount)}</span>
                  <span className="label">{u.noun}</span>
                </div>
              ))}
            </div>
          )}
          <section className="sec">
            <h2>Levels</h2>
            <p className="text-muted">
              {data.areasOpened} of 6 areas opened, {plural(data.trwiCount, "tRWI", "tRWI")} collected, {plural(data.editionsRetired, "edition")} retired
            </p>
            <Levels levels={data.levels} />
            <p className="mi-hint">
              <Icon name="trophy" className="ic-sm" />A ring fills on the way to the next level; the line under it says how many points are left. Areas are never added together.
            </p>
            {data.nextUp && <NextUp l={data.nextUp} />}
          </section>
        </div>

        <div className="mi-right">
          <section className="sec">
            <h2>
              Collection <small>{collectionLine(counted)}</small>
            </h2>
            <ul className="mi-coll">
              {(all ? counted : counted.slice(0, COLLECTION_FIRST)).map((i) => (
                <li key={key(i)}>
                  <button type="button" className="mi-piece" aria-pressed={opened ? key(opened) === key(i) : false} onClick={() => setOpen(key(i))}>
                    <Emblem seed={i.submissionId ?? key(i)} domain={i.domain} sdgs={i.sdgs} muted={i.withdrawn} />
                    <b>{i.title ?? `tRWI #${i.tokenId}`}</b>
                    <span>{plural(i.editionsHeld + i.editionsRetired, "edition")}</span>
                    {i.withdrawn ? (
                      <span className="badge badge-danger">
                        <Icon name="x" className="ic-sm" />
                        Withdrawn
                      </span>
                    ) : i.editionsRetired > 0 ? (
                      <span className="mi-retired">
                        <Icon name="seal" className="ic-sm" />
                        {i.editionsHeld > 0 ? `${i.editionsRetired} retired` : "retired"}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
              <li>
                <Link href="/marketplace" className="mi-piece mi-next">
                  <span className="emblem mi-add">
                    <Icon name="plus" />
                  </span>
                  <b>Next impact</b>
                  <span>add one</span>
                </Link>
              </li>
            </ul>
            {!all && counted.length > COLLECTION_FIRST && (
              <button className="btn btn-secondary btn-sm self-start" onClick={() => setAll(true)}>
                Show all {counted.length}
              </button>
            )}
          </section>

          <div className="mi-two">
            {opened && (
              <section className="sec">
                <p className="text-muted">Opened from your collection</p>
                <RetireCard item={opened} onDone={() => setTimeout(() => void reload(), 90_000)} />
                {opened.submissionId && !opened.withdrawn && (
                  <ShareImpact submissionId={opened.submissionId} editions={opened.editionsHeld + opened.editionsRetired} title={opened.title ?? "impact"} label="Share my impact" />
                )}
              </section>
            )}
            <div className="flex flex-col gap-8">
              <BadgeRow badges={[...data.badges, ...data.impactBadges]} />
              <StreakStrip months={data.streak.months} current={data.streak.current} longest={data.streak.longest} />
            </div>
          </div>

          <div className="mi-links">
            <Link href="/portfolio/history" className="opt opt-flat">
              <span className="icbox">
                <Icon name="list" />
              </span>
              <span>
                <b>History</b>
                <span className="block text-label text-subtle">What you bought and retired, with the price and the on-chain record</span>
              </span>
              <Icon name="chev" />
            </Link>
          </div>
          {ago && <p className="text-label text-subtle">Read from the purchase record on all networks, {ago}.</p>}
        </div>
      </div>
    </div>
  );
}

const COLLECTION_FIRST = 7;
const key = (i: Pick<CollectionItem, "chainId" | "tokenId">) => `${i.chainId}:${i.tokenId}`;
const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

function collectionLine(items: CollectionItem[]): string {
  const retired = items.filter((i) => i.editionsRetired > 0).length;
  const out = items.filter((i) => i.withdrawn).length;
  return [plural(items.length, "impact"), retired ? `${retired} retired` : null, out ? `${out} withdrawn` : null].filter(Boolean).join(", ");
}

export function Levels({ levels }: { levels: AreaLevel[] | null }) {
  return (
    <ul className="mi-rings">
      {AREAS.map((a) => {
        const l = levels?.find((x) => x.area === a);
        const lv = l?.level ?? 0;
        return (
          <li key={a} className={`card mi-ring ${lv ? "" : "off"}`}>
            <Ring value={l?.progress ?? 0} level={lv || undefined} icon={areaIcon(a)} label={lv ? `${areaName(a)} level ${lv}` : `${areaName(a)} not started`} />
            <b>{areaName(a)}</b>
            {lv ? (
              <>
                <span>{l!.name}</span>
                {l!.toNext !== null && <span>{fmtPointsToGo(l!.toNext)} points to go</span>}
              </>
            ) : (
              <span>not started</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function NextUp({ l }: { l: AreaLevel }) {
  return (
    <div className="card mi-next-up">
      <span className="medal">
        <Icon name={areaIcon(l.area)} />
      </span>
      <div>
        <b>
          Next up: {areaName(l.area)} level {l.nextLevel}
        </b>
        <span>{l.nextName}</span>
        <span className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(l.progress * 100)} aria-label={`${Math.round(l.progress * 100)}% of the way`}>
          <i style={{ width: `${Math.round(l.progress * 100)}%` }} />
        </span>
      </div>
    </div>
  );
}

export function badgeIcon(b: Pick<Badge, "icon" | "family" | "id">): IconName {
  if (b.family === "impact") {
    const actionType = b.id.replace(/^impact_/, "").replace(/_\d+$/, "");
    return unitIcon({ actionType, domain: b.icon as never });
  }
  return b.icon as IconName;
}

function BadgeRow({ badges }: { badges: Dated<Badge>[] }) {
  const earned = badges.filter((b) => b.earned);
  const open = badges
    .filter((b) => !b.earned)
    .sort((a, b) => (b.have ?? 0) / (b.need ?? 1) - (a.have ?? 0) / (a.need ?? 1));
  const shown = [...earned, ...open].slice(0, 9);
  const more = badges.length - shown.length;
  return (
    <section className="sec">
      <h2>
        Badges <small>{earned.length} earned</small>
      </h2>
      <ul className="mi-badges">
        {shown.map((b) => (
          <li key={b.id}>
            <Link href={`/portfolio/badges#${b.id}`} className="mi-badge">
              <span className={`medal ${b.earned ? "" : "medal-off"}`}>
                <Icon name={badgeIcon(b)} />
              </span>
              <span>{b.name}</span>
            </Link>
          </li>
        ))}
        {more > 0 && (
          <li>
            <Link href="/portfolio/badges" className="mi-badge">
              <span className="medal medal-off">
                <Icon name="plus" />
              </span>
              <span>{more} more</span>
            </Link>
          </li>
        )}
      </ul>
    </section>
  );
}

const LETTERS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

export function StreakStrip({ months, current, longest }: { months: number[]; current: number; longest: number }) {
  const now = new Date();
  const year = now.getUTCFullYear();
  const set = new Set(months);
  const nowM = monthIndex(now);
  return (
    <section className="sec">
      <h2>
        Streak <small>{current > 0 ? `${plural(current, "month")} in a row, longest ${longest}` : longest > 0 ? `longest ${plural(longest, "month")}` : "no month yet"}</small>
      </h2>
      <div className="mi-streak" role="img" aria-label={`Months of ${year} with a purchase or a retirement: ${LETTERS.map((_, m) => (set.has(year * 12 + m) ? m + 1 : null)).filter(Boolean).join(", ") || "none"}`}>
        {LETTERS.map((l, m) => (
          <span key={m} className={set.has(year * 12 + m) ? "on" : year * 12 + m > nowM ? "later" : ""}>
            <i />
            {l}
          </span>
        ))}
      </div>
      <p className="text-label text-subtle">A month counts when you buy or retire at least once. A gap starts the count again from one.</p>
    </section>
  );
}

function WithdrawnNote({ item }: { item: CollectionItem }) {
  return (
    <div className="note note-bad" role="status">
      <Icon name="x" />
      <div>
        <b>
          {item.title ?? `tRWI #${item.tokenId}`} was withdrawn{item.withdrawnAt ? ` on ${fmtDate(item.withdrawnAt)}` : ""}
        </b>
        {item.withdrawnReason && <p className="quote mt-2">“{item.withdrawnReason}”</p>}
        <p className="mt-2">
          Your {plural(item.editionsHeld + item.editionsRetired, "edition")} stay in your wallet, marked Withdrawn. They can no longer be retired or resold, and there is no refund. Points from
          it are removed.
        </p>
        {item.submissionId && (
          <Link href={`/submission/${item.submissionId}`} className="textlink mt-2">
            <Icon name="doc" />
            Read the decision
          </Link>
        )}
      </div>
    </div>
  );
}

function MyImpactSkeleton() {
  return (
    <div className="mi-page" aria-busy="true" aria-label="Reading your impact">
      <div className="mi-left">
        <div className="tiles">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skel h-[104px]" />
          ))}
        </div>
        <span className="skel h-6 w-2/3" />
        <ul className="mi-rings">
          {AREAS.map((a) => (
            <li key={a} className="skel h-[176px]" />
          ))}
        </ul>
      </div>
    </div>
  );
}

