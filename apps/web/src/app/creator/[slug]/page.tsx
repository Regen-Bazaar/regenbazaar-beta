import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { organizations } from "@rb/db/schema";
import type { Badge } from "@rb/impact-engine";
import { getDb } from "../../../lib/db";
import { currentNetwork } from "../../../lib/network-server";
import { creatorProgress } from "../../../lib/purchase-record/progress";
import { loadCatalogue, type CatalogueRow } from "../../../lib/catalogue-load";
import { countryName } from "../../../lib/impact-facts";
import { safeHref } from "../../../lib/safe-link";
import { ListingCard } from "../../../components/ListingCard";
import { Icon } from "../../../components/ui/Icon";
import { Levels, NextUp } from "../../../components/my-impact/MyImpact";
import { badgeIconName } from "../../../components/profile/badge-icon";
import { fmtAmount, unitIcon } from "../../../components/my-impact/data";
import { ShareLink } from "../../../components/profile/ShareLink";
import "../../portfolio/my-impact.css";
import "../../profile.css";

export const dynamic = "force-dynamic";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthYear = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const BADGES_SHOWN = 4;

function BadgeItem({ b }: { b: Badge }) {
  return (
    <li className="mi-badge" title={b.rule}>
      <span className={`medal ${b.earned ? "" : "medal-off"}`}>
        <Icon name={badgeIconName(b)} />
      </span>
      <span className={b.earned ? "" : "text-subtle"}>{b.name}</span>
    </li>
  );
}

const loadCreator = cache(async (slug: string) => {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const db = await getDb();
  const [org] = await db.select().from(organizations).where(eq(organizations.slug, slug)).limit(1);
  return org ?? null;
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const org = await loadCreator(slug);
  if (!org) return { title: "Impact creator not found", robots: { index: false } };
  return {
    title: org.name,
    description: `Verified impact by ${org.name} on Regen Bazaar: impacts, levels in each area and badges.`,
    alternates: { canonical: `/creator/${encodeURIComponent(slug)}` },
  };
}

// Public profile of a creator: what is verified and listed, levels per area, badges. A creator is public as an
// organisation; the page shows no wallet address and no link to a block explorer.
export default async function CreatorProfile({ params }: { params: Promise<{ slug: string }> }) {
  const org = await loadCreator((await params).slug);
  if (!org) notFound();
  const db = await getDb();
  // One impact, one network: levels, badges, counts and cards are those of the network the visitor is on.
  const net = await currentNetwork();
  const c = await creatorProgress(db, org.walletAddress, { chainId: net.chain.id });
  const live = c.listings.filter((l) => !l.withdrawn);

  const ids = [...new Set(live.map((l) => l.submissionId))];
  const cards: CatalogueRow[] = (await loadCatalogue(db, net, { ids })).filter((r) => r.card.state !== "unlisted");
  cards.sort((a, b) => b.created - a.created);
  const onSale = cards.filter((r) => r.buyable).length;

  const place = [org.region, countryName({ country: org.country })].filter(Boolean).join(", ");
  const since = live.length ? new Date(Math.min(...c.listings.map((l) => l.createdAt.getTime()))) : null;
  const site = safeHref(org.website);
  const opened = c.levels.filter((l) => l.level > 0).length;
  // Earned first (the nine creator badges, then badges for units delivered), then the creator badges still open.
  const badges = [...c.badges.filter((b) => b.earned), ...c.impactBadges.filter((b) => b.earned), ...c.badges.filter((b) => !b.earned)];
  const earned = badges.filter((b) => b.earned).length;
  const tiles = [
    ...c.units.slice(0, 2).map((u) => ({ key: u.actionType, icon: unitIcon(u), num: fmtAmount(u.amount), label: u.noun })),
    ...(c.buyers > 0 ? [{ key: "buyers", icon: "users" as const, num: c.buyers.toLocaleString("en-US"), label: c.buyers === 1 ? "buyer" : "buyers" }] : []),
  ];

  const head = (
    <header className="pf-head">
      <span className="pf-face" aria-hidden="true">
        {(org.name.trim()[0] ?? "?").toUpperCase()}
      </span>
      <div className="min-w-0">
        <h1>{org.name}</h1>
        {place && (
          <span className="fact text-muted">
            <Icon name="pin" />
            {place}
          </span>
        )}
        {since && (
          <span className="fact text-muted">
            <Icon name="shield" />
            on Regen Bazaar since {monthYear(since)}
          </span>
        )}
      </div>
    </header>
  );

  const about = (
    <>
      {org.mission && <p className="pf-about">{org.mission}</p>}
      <div className="pf-acts flex flex-wrap gap-2">
        {site && (
          <a href={site} target="_blank" rel="noopener noreferrer nofollow" className="btn btn-secondary btn-sm">
            <Icon name="globe" />
            <span className="max-w-[24ch] truncate">{new URL(site).host.replace(/^www\./, "")}</span>
          </a>
        )}
        <ShareLink title={`${org.name} on Regen Bazaar`} path={`/creator/${org.slug}`} />
      </div>
    </>
  );

  if (live.length === 0) {
    return (
      <main className="page-wrap pf">
        <div className="pf-side">
          {head}
          {about}
        </div>
        <div className="pf-main">
          <div className="card state">
            <span className="medal medal-off">
              <Icon name="seal" />
            </span>
            <h2>No verified impact on this network yet</h2>
            <p>Impacts appear here once a validator has checked them. Levels and badges start with the first one.</p>
            <Link href="/marketplace" className="textlink">
              <Icon name="store" />
              See the marketplace
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="page-wrap pf">
      <div className="pf-side">
        {head}
        {about}
        <section className="sec pf-levels">
          <h2>Levels</h2>
          <p className="text-muted">
            {opened} of 6 areas opened, {plural(c.verifiedImpacts, "verified impact")}
          </p>
          <Levels levels={c.levels} />
          <p className="mi-hint">
            <Icon name="trophy" />
            A ring fills on the way to the next level; the line under it says how many points are left to the next level.
          </p>
          {c.nextUp && <NextUp l={c.nextUp} />}
        </section>
      </div>
      <div className="pf-main">
        {tiles.length > 0 && (
          <div className="tiles">
            {tiles.map((t) => (
              <div key={t.key} className="tile">
                <Icon name={t.icon} />
                <span className="num">{t.num}</span>
                <span className="label">{t.label}</span>
              </div>
            ))}
          </div>
        )}
        <section className="sec">
          <h2>
            Impacts{" "}
            <small>
              {c.verifiedImpacts} verified, {onSale} on sale
            </small>
          </h2>
          <div className="flex flex-col gap-2.5">
            {cards.map((r) => (
              <ListingCard key={r.id} item={{ ...r.card, gives: null }} />
            ))}
          </div>
        </section>
        <section className="sec pf-last">
          <h2>
            Badges{" "}
            <small>
              {earned} of {badges.length}
            </small>
          </h2>
          <ul className="mi-badges pf-badges">
            {badges.slice(0, BADGES_SHOWN).map((b) => (
              <BadgeItem key={b.id} b={b} />
            ))}
          </ul>
          {badges.length > BADGES_SHOWN && (
            <details className="pf-all">
              <summary className="textlink">
                <span className="pf-closed">See all {badges.length}</span>
                <span className="pf-opened">Show fewer</span>
              </summary>
              <ul className="mi-badges pf-badges">
                {badges.slice(BADGES_SHOWN).map((b) => (
                  <BadgeItem key={b.id} b={b} />
                ))}
              </ul>
            </details>
          )}
        </section>
      </div>
    </main>
  );
}
