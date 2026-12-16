"use client";

import Link from "next/link";
import { useState } from "react";
import { BuyButton, type BuySummary } from "../BuyButton";
import { TestTokens } from "../TestTokens";
import { SplitBar } from "./parts";
import { Icon, type IconName } from "../ui/Icon";
import { Note } from "../ui/Note";
import { saleSplitBps } from "../../lib/partner-share";
import { fmtQty } from "../../lib/impact-facts";
import { fmtPoints, IMPACT_AREAS, type AreaPoints } from "@rb/impact-engine";
import { areaName } from "../my-impact/data";

export interface BuyBlockProps {
  listingId: string;
  impact: { id: string; name: string; domain: string | null; sdgs: number[]; creator: string; iv: string };
  one: number; // price of one edition in the sale currency
  symbol: string;
  max: number; // editions of the impact
  bought: number | null; // null: the purchase record cannot be read
  cap: number; // editions that can be sold now (the edition limit), `max` when there is no limit
  limited: boolean;
  partner: { name: string; feeBps: number } | null;
  facts: { actionType: string; icon: IconName; noun: string; unit: string; quantity: number }[]; // of the whole impact
  testMint: boolean;
  points?: AreaPoints; // points one edition gives per area
  proofLevel?: string | null;
  creatorWallet?: string;
}

/**
 * The part of the impact page that depends on how many editions the buyer chose: the editions grid with the
 * chosen ones marked, the buy card, and the phone buy bar. The purchase itself is `BuyButton`.
 */
export function BuyBlock({ listingId, impact, one, symbol, max, bought, cap, limited, partner, facts, testMint, points, proofLevel, creatorWallet }: BuyBlockProps) {
  const leftNow = bought === null ? null : Math.max(0, cap - bought);
  const later = max - cap;
  // Without the record the stepper is bounded by the impact's editions; the server and the contract refuse more than is left.
  const most = Math.max(1, leftNow ?? cap);
  const canBuy = leftNow === null || leftNow > 0;
  const [chosen, setChosen] = useState(1);
  const qty = Math.min(Math.max(1, chosen), most);

  const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const total = one * qty;
  const eds = `${qty} ${qty === 1 ? "edition" : "editions"}`;
  const share = (100 * qty) / max;
  // A share is shown in whole things only: "0.1 teachers" says nothing.
  const mine = facts.map((f) => ({ ...f, part: (f.quantity * qty) / max })).filter((f) => f.part >= 1);
  const summary: BuySummary = {
    id: impact.id,
    name: impact.name,
    domain: impact.domain,
    sdgs: impact.sdgs,
    price: `${money(total)} ${symbol}`,
    symbol,
    creator: impact.creator,
    creatorGets: `${((total * saleSplitBps(partner?.feeBps ?? 0).creator) / 10_000).toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} ${symbol}`,
    facts: mine.slice(0, 3).map((f) => ({ icon: f.icon, num: fmtQty(f.part), noun: f.noun })),
    editions: qty,
    points: points ? { perEdition: points, proofLevel: proofLevel ?? null, left: leftNow, creatorWallet: creatorWallet ?? null } : undefined,
  };
  const gains = points ? IMPACT_AREAS.filter((a) => points[a] > 0).map((a) => `+${fmtPoints(points[a] * qty)} ${areaName(a)}`) : [];
  const start = bought ?? 0;

  return (
    <>
      <section className="sec">
        <h2>{max} editions</h2>
        {max <= 400 && (
          <div
            className="eds"
            role="img"
            aria-label={bought === null ? `${max} editions, ${qty} chosen` : `${bought} of ${max} editions sold, ${qty} chosen`}
          >
            {Array.from({ length: max }, (_, i) => (
              <i key={i} className={bought !== null && i < bought ? "sold" : canBuy && i < start + qty ? "own" : i >= cap ? "later" : ""} />
            ))}
          </div>
        )}
        <div className="keyrow">
          {bought !== null && (
            <span>
              <i className="sold" />
              {bought} sold
            </span>
          )}
          {canBuy && (
            <span>
              <i className="own" />
              {qty} chosen
            </span>
          )}
          {leftNow !== null && leftNow - (canBuy ? qty : 0) >= 0 && (
            <span>
              <i />
              {leftNow - (canBuy ? qty : 0)} left{later > 0 ? " now" : ""}
            </span>
          )}
          {later > 0 && (
            <span>
              <i className="later" />
              {later} later
            </span>
          )}
        </div>
        {limited && (
          <div className="card quest">
            <span className="medal medal-off">
              <Icon name="lock" />
            </span>
            <div>
              <b>
                {cap} of {max} available now
              </b>
              <span className="label">
                The other {later} open when the proof reaches level 2, or 30 days after the first sale. It keeps a new claim small until it is better evidenced.
              </span>
            </div>
          </div>
        )}
      </section>

      <div className="card buycard">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="block text-label text-subtle" id="qty-label">
              Editions
            </span>
            <div className="qty mt-1.5" role="group" aria-labelledby="qty-label">
              <button type="button" aria-label="One edition fewer" disabled={qty <= 1} onClick={() => setChosen((c) => Math.max(1, Math.min(c, most) - 1))}>
                <Icon name="minus" />
              </button>
              <span aria-live="polite">{qty}</span>
              <button type="button" aria-label="One edition more" disabled={!canBuy || qty >= most} onClick={() => setChosen((c) => Math.min(most, Math.max(1, c) + 1))}>
                <Icon name="plus" />
              </button>
            </div>
          </div>
          <div className="text-right">
            <span className="block text-label text-subtle">You pay</span>
            <div className="num mt-2">
              {money(total)} <span className="font-serif text-meta text-subtle">{symbol}</span>
            </div>
          </div>
        </div>
        {leftNow !== null && leftNow > 0 && qty === leftNow && (
          <Note title={leftNow === 1 ? "This is the last edition" : `These are the last ${leftNow} editions`}>
            After {leftNow === 1 ? "it" : "them"} the impact is sold out{later > 0 ? " for now" : ""} and stays on this page.
          </Note>
        )}
        <div className="border-y border-line py-3">
          <span className="text-label text-subtle">
            Your {eds} {qty === 1 ? "is" : "are"} {share.toLocaleString("en-US", { maximumFractionDigits: 2 })}% of this impact
          </span>
          {mine.length > 0 && (
            <div className="facts mt-1.5">
              {mine.slice(0, 2).map((f) => (
                <span key={f.actionType} className="fact">
                  <Icon name={f.icon} />
                  {fmtQty(f.part)} {f.unit}
                </span>
              ))}
            </div>
          )}
        </div>
        {gains.length > 0 && (
          <p className="flex items-start gap-2 text-meta">
            <Icon name="trophy" className="mt-1 text-accent" />
            <span>
              Gives you <b className="font-semibold">{gains.join(", ")}</b> points
              <span className="block text-label text-subtle">Each area has its own level; areas are never added together.</span>
            </span>
          </p>
        )}
        <SplitBar partner={partner} amount={{ value: total, digits: 4 }} />
        <div className="flex flex-wrap justify-between gap-x-4 text-label text-subtle">
          <span>
            All {max} editions: {money(one * max)} {symbol}
          </span>
          <span>Impact Value {impact.iv}</span>
        </div>
        {canBuy ? (
          <div className="hidden lg:block">
            <BuyButton listingId={listingId} editions={qty} label={`Buy ${eds}`} className="" summary={summary} />
          </div>
        ) : (
          <button type="button" className="btn btn-block hidden lg:inline-flex" disabled>
            No edition is available now
          </button>
        )}
        {canBuy && (
          <Link href="/terms" className="-my-2 inline-flex min-h-11 min-w-11 items-center self-start text-label text-subtle underline underline-offset-4 hover:text-fg">
            Terms
          </Link>
        )}
        {testMint && <TestTokens link />}
      </div>

      <div className="buybar">
        <div>
          <span className="price">
            {money(total)} <small>{symbol}</small>
          </span>
          <span className="label">
            {qty === 1
              ? leftNow === 1
                ? "the last edition"
                : leftNow !== null && later > 0
                  ? `1 edition, ${leftNow} left now`
                  : "1 edition"
              : `${eds}, ${money(one)} each`}
          </span>
        </div>
        {canBuy ? (
          <BuyButton listingId={listingId} editions={qty} label={`Buy ${eds}`} className="shrink-0" summary={summary} />
        ) : (
          <button type="button" className="btn" disabled>
            None available now
          </button>
        )}
      </div>
    </>
  );
}
