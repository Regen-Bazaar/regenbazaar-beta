import Link from "next/link";
import { cache } from "react";
import { notFound } from "next/navigation";
import { getDb } from "../../../lib/db";
import { currentNetwork } from "../../../lib/network-server";
import { publicPartners } from "../../../lib/partners";
import { partnerImpacts } from "../../../lib/partner-impacts";
import { safeHref } from "../../../lib/safe-link";
import { ListingCard } from "../../../components/ListingCard";
import { PartnerLogo } from "../../../components/partners/PartnerBits";
import { BackLink, SplitBar } from "../../../components/impact/parts";
import { Icon, type IconName } from "../../../components/ui/Icon";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

const bySlug = cache(async (slug: string) => (await publicPartners(await getDb())).find((p) => p.slug === slug) ?? null);

export async function generateMetadata({ params }: Props) {
  const p = await bySlug((await params).slug);
  return p
    ? { title: `${p.name}, partner`, description: p.description ?? undefined, alternates: { canonical: `/partners/${encodeURIComponent(p.slug)}` } }
    : { title: "Page not found", robots: { index: false } };
}

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function PartnerPage({ params }: Props) {
  const p = await bySlug((await params).slug);
  if (!p) notFound();
  const NETWORK = await currentNetwork();
  const impacts = (await partnerImpacts(await getDb(), NETWORK, [p])).get(p.id)!;
  const stopped = p.state === "suspended";
  const onSale = stopped ? [] : impacts.rows.filter((r) => r.buyable);
  // With nothing buyable the listed impacts stay visible, each with its own mark.
  const shown = (onSale.length ? onSale : impacts.rows).map((r) =>
    stopped && r.card.state === "sale" ? { ...r.card, state: "paused" as const, gives: null } : r.card,
  );
  const countries = new Set(impacts.rows.map((r) => r.country).filter(Boolean)).size;
  const noun = p.workNoun ?? "impact";
  const site = safeHref(p.website);
  const note: { icon: IconName; title: string; text: string } | null =
    p.state === "closed"
      ? { icon: "pause", title: "Not taking new impacts now", text: "What is already on sale stays on sale." }
      : stopped
        ? { icon: "pause", title: "Sales paused", text: "Regen Bazaar is checking this partner. Editions already bought stay with their buyers." }
        : p.state === "ended"
          ? {
              icon: "calendar",
              title: p.endedAt ? `Partner until ${day(p.endedAt)}` : "No longer a partner",
              text: `Impact that came through ${p.name} stays on sale, and it still gets its share.`,
            }
          : null;
  const tiles: { icon: IconName; num: string; label: string }[] = [
    { icon: "store", num: String(onSale.length), label: onSale.length === 1 ? "impact on sale" : "impacts on sale" },
    { icon: "grid", num: impacts.bought === null ? "?" : impacts.bought.toLocaleString("en-US"), label: impacts.bought === 1 ? "edition bought" : "editions bought" },
    { icon: "pin", num: String(countries), label: countries === 1 ? "country" : "countries" },
  ];

  return (
    <main className="page-wrap pp">
      <div className="-mb-5">
        <BackLink href="/partners">Partners</BackLink>
      </div>
      <div className="ptwo">
        <div>
          <div>
            <div className="phead">
              <PartnerLogo partner={p} size="l" />
              <h1 className={p.name.length > 30 ? "long" : undefined}>{p.name}</h1>
            </div>
            <div className="pmeta">
              <span className="fact">
                <Icon name={p.state !== "ended" && p.kind === "verifying" ? "eye" : "users"} />
                {p.state === "ended" ? "Former partner" : p.kind === "verifying" ? "Checks the work itself" : "Brings its members"}
              </span>
              {site && (
                <a href={site} target="_blank" rel="noopener noreferrer" className="textlink">
                  <Icon name="globe" />
                  Visit {p.name}
                </a>
              )}
            </div>
          </div>
          {note && (
            <div className="note">
              <Icon name={note.icon} />
              <div>
                <b>{note.title}</b>
                {note.text}
              </div>
            </div>
          )}
          {p.description && <p className="pp-desc">{p.description}</p>}
          {impacts.rows.length === 0 ? (
            <div className="card state">
              <span className="medal medal-off">
                <Icon name="store" />
              </span>
              <h2>No {noun} on sale yet</h2>
              <p>{p.emptyNote ?? `Nothing that came through ${p.name} is on sale on ${NETWORK.chain.name}.`}</p>
              <Link href="/marketplace" className="btn btn-primary">
                See impact you can buy
              </Link>
            </div>
          ) : (
            <>
              <div className="tiles">
                {tiles.map((t) => (
                  <div key={t.icon} className="tile">
                    <Icon name={t.icon} />
                    <span className="num">{t.num}</span>
                    <span className="label">{t.label}</span>
                  </div>
                ))}
              </div>
              <section className="sec" aria-labelledby="p-impacts">
                <h2 id="p-impacts">{onSale.length ? "Impact on sale" : "Impact"}</h2>
                <p className="pnote">{onSale.length ? "Price is for one edition. " : ""}IV is Impact Value, our index inside one area.</p>
                <div className="pcards">
                  {shown.map((card) => (
                    <ListingCard key={card.id} item={card} />
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
        <div>
          <section className="sec" aria-labelledby="p-checks">
            <h2 id="p-checks">Who checks what</h2>
            <div className="card px-3.5 py-1">
              {p.checksText && (
                <div className="ev">
                  <PartnerLogo partner={p} />
                  <div>
                    <b>{p.name}</b>
                    <span className="label">{p.checksText}</span>
                  </div>
                </div>
              )}
              <div className="ev">
                <span className="icbox">
                  <Icon name="shield" />
                </span>
                <div>
                  <b>Regen Bazaar</b>
                  <span className="label">
                    {p.kind === "verifying"
                      ? `Lists for sale the ${noun}s that ${p.name} has verified, each ${noun} once.`
                      : "A validator checks the proof of every impact and sets its proof level."}
                  </span>
                </div>
              </div>
            </div>
          </section>
          <section className="sec" aria-labelledby="p-money">
            <h2 id="p-money">Who gets the money</h2>
            <div className="card ppay psplit">
              <span>{p.workNoun ? `When a ${p.name} ${p.workNoun} is sold` : "When an edition is sold"}</span>
              <SplitBar partner={{ name: p.name, feeBps: p.feeBps }} />
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
