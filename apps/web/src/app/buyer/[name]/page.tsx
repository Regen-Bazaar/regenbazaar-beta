import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { inArray } from "drizzle-orm";
import { impactSubmissions } from "@rb/db/schema";
import { getDb } from "../../../lib/db";
import { nameKey } from "../../../lib/board-constants";
import { profileByKey } from "../../../lib/board-profile";
import { buyerProgress, type BuyerProgress } from "../../../lib/purchase-record/progress";
import { purchaseHistory } from "../../../lib/purchase-record/read";
import { sdgNumbers } from "../../../lib/sdg";
import { scopeChainId } from "../../../lib/network-scope";
import { currentNetwork } from "../../../lib/network-server";
import { Emblem } from "../../../components/ui/Emblem";
import { Icon } from "../../../components/ui/Icon";
import { Levels, StreakStrip } from "../../../components/my-impact/MyImpact";
import { fmtAmount, unitIcon } from "../../../components/my-impact/data";
import { badgeIconName } from "../../../components/profile/badge-icon";
import { ShareLink } from "../../../components/profile/ShareLink";
import { PUBLIC_LINE } from "../../../lib/board-constants";
import "../../portfolio/my-impact.css";
import "../../profile.css";

export const dynamic = "force-dynamic";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthYear = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// The wallet behind a name is read on the server and never leaves it: the page gets a name and what the name owns.
const loadBuyer = cache(async (raw: string) => {
  let key: string;
  try {
    key = nameKey(decodeURIComponent(raw));
  } catch {
    return null;
  }
  if (!key || key.length > 24) return null;
  const db = await getDb();
  const profile = await profileByKey(db, key);
  if (!profile) return null;
  const chainId = scopeChainId(await currentNetwork());
  const p: BuyerProgress = await buyerProgress(db, profile.wallet, new Date(), { chainId });
  const first = (await purchaseHistory(db, profile.wallet, { limit: 1000, chainId })).at(-1)?.date ?? null;
  const ids = [...new Set(p.holdings.map((h) => h.submissionId).filter((x): x is string => !!x))];
  const tags = ids.length ? await db.select({ id: impactSubmissions.id, tags: impactSubmissions.frameworkTags }).from(impactSubmissions).where(inArray(impactSubmissions.id, ids)) : [];
  const sdgs = new Map(tags.map((t) => [t.id, sdgNumbers((t.tags as { sdg?: unknown } | null)?.sdg)]));
  return { name: profile.displayName, key: profile.nameKey, p, first, sdgs };
});

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  const { name } = await params;
  const b = await loadBuyer(name);
  if (!b) return { title: "Profile not found", robots: { index: false } };
  return {
    title: b.name,
    description: `${b.name} owns impact that already happened: levels in each area, badges and a collection on Regen Bazaar.`,
    alternates: { canonical: `/buyer/${encodeURIComponent(b.key)}` },
  };
}

// Public profile of a buyer who joined the boards: the name they chose, levels per area, badges, streak, collection.
// No wallet address and no link to a block explorer. A buyer who left, or never joined, has no page (404).
export default async function BuyerProfile({ params }: { params: Promise<{ name: string }> }) {
  const b = await loadBuyer((await params).name);
  if (!b) notFound();
  const { p } = b;
  const pieces = p.holdings
    .filter((h) => !h.ownImpact && !h.withdrawn && h.submissionId)
    .sort((a, c) => Number(c.editionsHeld + c.editionsRetired) - Number(a.editionsHeld + a.editionsRetired));
  const badges = [...p.badges, ...p.impactBadges].filter((x) => x.earned);

  return (
    <main className="page-wrap pf">
      <div className="pf-side">
        <header className="pf-head">
          <span className="pf-face pf-face-buyer" aria-hidden="true">
            {b.name.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <h1>{b.name}</h1>
            {b.first && (
              <span className="fact text-muted">
                <Icon name="calendar" />
                owns impact since {monthYear(b.first)}
              </span>
            )}
          </div>
        </header>
        <div className="pf-acts flex flex-wrap gap-2">
          <ShareLink title={`${b.name} on Regen Bazaar`} path={`/buyer/${encodeURIComponent(b.key)}`} />
        </div>
        {p.units.length > 0 && (
          <div className="tiles">
            {p.units.slice(0, 3).map((u) => (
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
            {p.areasOpened} of 6 areas opened, {plural(p.trwiCount, "impact")} collected, {plural(p.editionsRetired, "edition")} retired
          </p>
          <Levels levels={p.levels} />
          <p className="mi-hint">
            <Icon name="trophy" />
            A ring fills on the way to the next level; the line under it says how many points are left to the next level.
          </p>
        </section>
        {p.streak.longest > 0 && <StreakStrip months={p.streak.months} current={p.streak.current} longest={p.streak.longest} />}
      </div>

      <div className="pf-main">
        {pieces.length === 0 ? (
          <div className="card state">
            <span className="medal medal-off">
              <Icon name="grid" />
            </span>
            <h2>Nothing in the collection yet</h2>
            <p>The collection, levels and badges of {b.name} start with the first edition.</p>
            <Link href="/marketplace" className="textlink">
              <Icon name="store" />
              See the marketplace
            </Link>
          </div>
        ) : (
          <section className="sec">
            <h2>
              Collection <small>{plural(pieces.length, "impact")}</small>
            </h2>
            <ul className="mi-coll">
              {pieces.map((h) => (
                <li key={`${h.chainId}:${h.tokenContract}:${h.tokenId}`}>
                  <Link href={`/submission/${h.submissionId}`} className="mi-piece">
                    <Emblem seed={h.submissionId!} domain={h.domain} sdgs={b.sdgs.get(h.submissionId!) ?? []} className={h.editionsRetired > 0 ? "pf-retired" : ""} />
                    <b className="pf-piece-title">{h.title}</b>
                    <span className="text-label text-subtle">{plural(h.editionsHeld + h.editionsRetired, "edition")}</span>
                    {h.editionsRetired > 0 && (
                      <span className="mi-retired">
                        <Icon name="seal" className="ic-sm" />
                        {h.editionsHeld > 0 ? `${h.editionsRetired} retired` : "retired"}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="hint">
              <Icon name="seal" />a gold frame marks retired editions
            </p>
          </section>
        )}
        {badges.length > 0 && (
          <section className="sec pf-last">
            <h2>
              Badges <small>{badges.length} earned</small>
            </h2>
            <ul className="mi-badges pf-badges">
              {badges.map((x) => (
                <li key={x.id} className="mi-badge" title={x.rule}>
                  <span className="medal">
                    <Icon name={badgeIconName(x)} />
                  </span>
                  <span>{x.name}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="hint pf-last">
          <Icon name="link" />
          {PUBLIC_LINE.replace("Your profile shows the name you chose.", "This profile shows the name its owner chose.")}
        </p>
      </div>
    </main>
  );
}
