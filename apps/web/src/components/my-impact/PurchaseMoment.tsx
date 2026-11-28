"use client";

import { useEffect, useState } from "react";
import { BUYER_BADGES, fmtPoints, purchaseMoments, type AreaPoints } from "@rb/impact-engine";
import { Icon, type IconName } from "../ui/Icon";
import { areaIcon, areaName, type MyImpactData } from "./data";

// One read per wallet and page: the snapshot is taken when the impact page opens, before any purchase, so the
// purchase record (1 to 2 minutes behind) never counts the new editions twice.
const snapshots = new Map<string, Promise<MyImpactData | null>>();

export function usePointsSnapshot(wallet: string | undefined): MyImpactData | null | undefined {
  const [data, setData] = useState<MyImpactData | null | undefined>(undefined);
  useEffect(() => {
    if (!wallet) return;
    const k = wallet.toLowerCase();
    if (!snapshots.has(k)) {
      snapshots.set(
        k,
        fetch(`/api/my-impact?wallet=${encodeURIComponent(wallet)}`, { cache: "no-store" })
          .then((r) => (r.ok ? (r.json() as Promise<MyImpactData>) : null))
          .catch(() => null),
      );
    }
    let live = true;
    void snapshots.get(k)!.then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [wallet]);
  return data;
}

const badgeName = (id: string) => BUYER_BADGES.find((b) => b.id === id)?.name ?? id;

/** "+0.24 Environment", a level reached, a badge: what this purchase changed, shown in the done sheet. */
export function PurchaseMoment({
  before,
  wallet,
  points,
  editions,
  summaryId,
}: {
  before: MyImpactData | null | undefined;
  wallet: string | undefined;
  points: { perEdition: AreaPoints; proofLevel: string | null; left: number | null; creatorWallet: string | null };
  editions: number;
  summaryId: string;
}) {
  useEffect(() => {
    // After a purchase the next impact page must read the wallet again.
    if (wallet) snapshots.delete(wallet.toLowerCase());
  }, [wallet]);
  const own = !!wallet && !!points.creatorWallet && wallet.toLowerCase() === points.creatorWallet.toLowerCase();
  if (own) return <p className="text-center text-label text-subtle">This is your own impact, so it adds no buyer points.</p>;
  const m = purchaseMoments({
    points: before?.points ?? { environment: 0, animal_welfare: 0, education: 0, poverty: 0, social: 0, health: 0 },
    perEdition: points.perEdition,
    editions,
    trwiCount: before?.trwiCount ?? 0,
    ownsThisToken: !!before?.collection.some((c) => c.submissionId === summaryId && !c.withdrawn),
    proofLevel: points.proofLevel,
    editionsLeft: points.left,
    earned: before ? before.badges.filter((b) => b.earned).map((b) => b.id) : [],
    own: false,
  });
  if (!m.gained.length) return null;
  // Without the snapshot only the points are certain; levels and badges need the wallet's earlier state.
  const sure = before != null;
  return (
    <div className="flex flex-col gap-2">
      <div className="tiles">
        {m.gained.map((g) => (
          <div key={g.area} className="tile">
            <Icon name={areaIcon(g.area)} />
            <span className="num">+{fmtPoints(g.points)}</span>
            <span className="label">{areaName(g.area)} points</span>
          </div>
        ))}
      </div>
      {sure &&
        m.levelUps.map((l) => (
          <div key={l.area} className="card quest">
            <span className="medal">
              <Icon name={areaIcon(l.area)} />
            </span>
            <div>
              <b>
                {areaName(l.area)} level {l.to}: {l.name}
              </b>
              <span className="label">{l.from === 0 ? "A new area opened in your impact." : `Up from level ${l.from}.`}</span>
            </div>
          </div>
        ))}
      {sure &&
        m.badges.map((id) => (
          <div key={id} className="card quest">
            <span className="medal">
              <Icon name={(BUYER_BADGES.find((b) => b.id === id)?.icon ?? "seal") as IconName} />
            </span>
            <div>
              <b>Badge: {badgeName(id)}</b>
              <span className="label">{BUYER_BADGES.find((b) => b.id === id)?.rule}</span>
            </div>
          </div>
        ))}
    </div>
  );
}
