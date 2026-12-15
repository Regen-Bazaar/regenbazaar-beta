"use client";

import { useState } from "react";
import { useAccount } from "wagmi";
import { BUYER_BADGES, CREATOR_BADGES, type Badge } from "@rb/impact-engine";
import { Icon } from "../ui/Icon";
import { badgeIcon, useMyImpact } from "./MyImpact";
import { fmtAmount, fmtDate, type Dated } from "./data";
import { useCreatorProgress } from "./creator-data";

type Shown = Pick<Badge, "id" | "family" | "name" | "rule" | "icon" | "earned" | "have" | "need" | "unit"> & { earnedAt: string | null };

const blank = (defs: readonly { id: string; family: Badge["family"]; name: string; rule: string; icon: string }[]): Shown[] =>
  defs.map((d) => ({ ...d, earned: false, earnedAt: null }));

/** Every badge with its rule; earned ones in gold with their date. Without a wallet the rules are still shown. */
export function AllBadges() {
  const { address, isConnected } = useAccount();
  const me = useMyImpact(isConnected ? address : undefined);
  const creator = useCreatorProgress(isConnected ? address : undefined);
  const [side, setSide] = useState<"buyer" | "creator">("buyer");
  const buyer: Shown[] = me.data?.badges ?? blank(BUYER_BADGES);
  const impact: Dated<Badge>[] = me.data?.impactBadges ?? [];
  const creatorBadges: Shown[] = creator.data?.badges ?? blank(CREATOR_BADGES);
  const closest = me.data?.closest ?? null;

  return (
    <div className="mt-5 flex max-w-[960px] flex-col gap-8">
      <div className="seg" role="tablist" aria-label="Whose badges">
        <button role="tab" aria-selected={side === "buyer"} onClick={() => setSide("buyer")}>
          As a buyer
        </button>
        <button role="tab" aria-selected={side === "creator"} onClick={() => setSide("creator")}>
          As an impact creator
        </button>
      </div>
      {side === "buyer" ? (
        <>
          <Group title="Buyer badges" note={`${buyer.filter((b) => b.earned).length} of ${buyer.length}`} badges={buyer} />
          <Group
            title="Impact badges"
            note={impact.length ? `${impact.filter((b) => b.earned).length} so far, grow with what you own` : "grow with what you own"}
            badges={impact}
            empty="Each kind of work you own a share of gets its own badge at 10, 100 and 1,000 units: 100 mangroves, 1,000 kg of waste, 100 students."
          />
          {closest && <Closest b={closest} />}
        </>
      ) : (
        <Group
          title="Impact creator badges"
          note={`${creatorBadges.filter((b) => b.earned).length} of ${creatorBadges.length}`}
          badges={creatorBadges}
          empty={undefined}
        />
      )}
      <p className="mi-hint">
        <Icon name="lock" className="ic-sm" />
        Your buyer badges appear on no public page until you join a board. Impact creator badges belong to the impacts you delivered, which are public.
      </p>
    </div>
  );
}

function Group({ title, note, badges, empty }: { title: string; note: string; badges: Shown[]; empty?: string }) {
  return (
    <section className="sec">
      <h2>
        {title} <small>{note}</small>
      </h2>
      {badges.length === 0 && empty ? (
        <p className="text-muted">{empty}</p>
      ) : (
        <ul className="mi-badges-all">
          {badges.map((b) => (
            <li key={b.id} id={b.id} className="mi-badge">
              <span className={`medal ${b.earned ? "" : "medal-off"}`}>
                <Icon name={badgeIcon(b)} />
              </span>
              <b className="font-medium">{b.name}</b>
              <span className="text-label text-subtle">
                {b.earned ? (b.earnedAt ? `earned ${fmtDate(b.earnedAt)}` : "earned") : b.need && b.have ? `${fmtAmount(b.have)} of ${fmtAmount(b.need)}` : b.rule}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Closest({ b }: { b: Shown }) {
  const pct = Math.round(((b.have ?? 0) / (b.need ?? 1)) * 100);
  return (
    <div className="card mi-next-up">
      <span className="medal medal-off">
        <Icon name={badgeIcon(b)} />
      </span>
      <div>
        <b>Closest: {b.name}</b>
        <span>
          {fmtAmount(b.have ?? 0)} of {fmtAmount(b.need ?? 0)} {b.unit ?? ""}
        </span>
        <span className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${pct}% of the way`}>
          <i style={{ width: `${pct}%` }} />
        </span>
      </div>
    </div>
  );
}
