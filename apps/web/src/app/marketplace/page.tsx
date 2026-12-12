import Link from "next/link";
import { Fragment } from "react";
import { and, eq, sql } from "drizzle-orm";
import { listings } from "@rb/db/schema";
import { getDb } from "../../lib/db";
import { currentNetwork } from "../../lib/network-server";
import { enabledNetworks } from "../../lib/networks";
import { AREA_CHIP, AREA_ICON, countryName, isArea, proofNumber } from "../../lib/impact-facts";
import { SORTS, catalogueHref, effectiveSort, filterItems, sortItems, type CatFilter, type CatItem } from "../../lib/catalogue";
import { SDG_COLORS, SDG_SHORT, sdgInk, sdgNumber } from "../../lib/sdg";
import { loadCatalogue, type CatalogueRow } from "../../lib/catalogue-load";
import { ListingCard } from "../../components/ListingCard";
import { CatalogueSheets } from "../../components/CatalogueSheets";
import { PartnerLogo } from "../../components/partners/PartnerBits";
import { PartnerShelf } from "../../components/partners/PartnerShelf";
import { publicPartners } from "../../lib/partners";
import { shelfPartners } from "../../lib/partner-public";
import { Icon } from "../../components/ui/Icon";

export const metadata = {
  title: "Marketplace",
  description: "Buy impact that already happened. Each tRWI edition is a share of real work checked by a validator.",
  // Filters only narrow this one page: every filtered URL points search engines here.
  alternates: { canonical: "/marketplace" },
};

export const dynamic = "force-dynamic";

type Search = { domain?: string; sdg?: string; q?: string; proof?: string; sort?: string; country?: string; all?: string; partner?: string };
type Row = CatalogueRow;

export default async function Marketplace({ searchParams }: { searchParams: Promise<Search> }) {
  const NETWORK = await currentNetwork();
  const sp = await searchParams;
  const db = await getDb();
  const all: Row[] = await loadCatalogue(db, NETWORK);

  const partners = await publicPartners(db);
  const area = isArea(sp.domain) ? sp.domain : undefined;
  const filter: CatFilter = {
    area,
    proof: proofNumber(sp.proof) || undefined,
    country: all.some((r) => r.country === sp.country) ? sp.country : undefined,
    sdg: sdgNumber(sp.sdg ?? "") ?? undefined,
    q: (sp.q ?? "").trim().slice(0, 80) || undefined,
    partner: partners.some((p) => p.slug === sp.partner) || (partners.length > 1 && sp.partner === "any") ? sp.partner : undefined,
    all: sp.all === "1" || undefined,
  };
  const sort = effectiveSort(sp.sort, area);
  const rows = sortItems(filterItems(all, filter), sort);
  const hidden = filterItems(all, { ...filter, all: true }).length - rows.length;

  // What the chips offer comes from what this network has.
  const areas = Object.keys(AREA_CHIP).filter((d) => all.some((r) => r.area === d)) as (keyof typeof AREA_CHIP)[];
  const countries = [...new Set(all.map((r) => r.country).filter((c): c is string => !!c))]
    .map((code) => ({ code, name: countryName({ country: code }) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const sdgs = [...new Set(all.flatMap((r) => r.sdg))].sort((a, b) => a - b);
  const items: CatItem[] = all.map(({ card: _card, ...item }) => item);

  const href = (patch: Partial<Record<keyof Search, string | boolean | undefined>>) =>
    catalogueHref({
      q: filter.q,
      domain: filter.area,
      proof: filter.proof ? `P${filter.proof}` : "",
      country: filter.country,
      sdg: filter.sdg ? `SDG-${filter.sdg}` : "",
      partner: filter.partner,
      all: filter.all,
      sort: sort === "new" ? "" : sort,
      ...patch,
    });
  // Leaving an area drops the Impact Value order with it.
  const areaHref = (d: string) => href({ domain: d, sort: d || sort !== "iv" ? (sort === "new" ? "" : sort) : "" });
  const active = !!(filter.area || filter.proof || filter.country || filter.sdg || filter.partner || filter.q);

  // "From partners": only in the default view, so it never mixes with what the visitor asked for.
  const shelf = !active && !filter.all && sort === "new" ? shelfPartners(partners, all) : [];
  // The block follows the first rows: two cards on a phone, four on a wider screen.
  const phoneAt = Math.min(2, rows.length) - 1;
  const wideAt = Math.min(4, rows.length) - 1;
  const chosen = partners.find((p) => p.slug === filter.partner) ?? null;
  const withoutPartner = filterItems(all, { ...filter, partner: undefined }).length;
  const fromChosen = chosen ? filterItems(all, { partner: chosen.slug }).length : 0;

  // Why a chosen partner shows nothing.
  const why = [
    filter.q ? `matches “${filter.q}”` : filter.country || filter.sdg ? "matches these filters" : "",
    filter.proof ? `is at proof level ${filter.proof} or more` : "",
  ].filter(Boolean);
  const chosenMiss = !chosen
    ? ""
    : fromChosen === 0
      ? `Nothing that came through ${chosen.name} is on sale on ${NETWORK.chain.name} yet.`
      : `Nothing that came through ${chosen.name}${area ? ` in ${AREA_CHIP[area]}` : ""} ${why.join(" and ") || "is on sale"}.`;

  const areaChips = (
    <>
      <Link rel="nofollow" href={areaHref("")} className="chip" aria-current={!area ? "true" : undefined}>
        All
      </Link>
      {areas.map((d) => (
        <Link key={d} rel="nofollow" href={areaHref(area === d ? "" : d)} className="chip" aria-current={area === d ? "true" : undefined}>
          <Icon name={AREA_ICON[d]} />
          {AREA_CHIP[d]}
        </Link>
      ))}
    </>
  );

  const sortLabel = SORTS.find((s) => s.key === sort)?.label.toLowerCase() ?? "newest first";
  const legend =
    rows.length > 0 ? (
      <p className="text-label text-subtle">
        {rows.length} {rows.length === 1 ? "impact" : "impacts"}, {sortLabel}. Price is for one edition. IV is Impact Value, our index inside one area.
        {hidden > 0 && (
          <>
            {" "}
            <Link rel="nofollow" href={href({ all: true })} className="link">
              {hidden} more {hidden === 1 ? "is" : "are"} sold out or not on sale
            </Link>
            .
          </>
        )}
      </p>
    ) : null;

  // Where to send a visitor when this network has nothing: the network with the most listed impacts.
  let elsewhere: { key: string; name: string; count: number } | null = null;
  if (all.length === 0) {
    const counts = await db
      .select({ chainId: listings.chainId, n: sql<number>`count(*)::int` })
      .from(listings)
      .where(and(eq(listings.active, true)))
      .groupBy(listings.chainId);
    for (const n of enabledNetworks()) {
      const c = counts.find((x) => x.chainId === n.chain.id)?.n ?? 0;
      if (n.key !== NETWORK.key && c > (elsewhere?.count ?? 0)) elsewhere = { key: n.key, name: n.chain.name, count: c };
    }
  }

  return (
    <main className="page-wrap flex flex-col gap-5 py-5 lg:gap-8 lg:py-10">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-[1.875rem] lg:text-[clamp(2.5rem,4vw,3.5rem)]">Marketplace</h1>
        <Link href="/guide?tab=buy" className="textlink">
          <Icon name="book" />
          New here? How to buy
        </Link>
      </div>

      {all.length === 0 ? (
        <div className="card state mx-auto w-full max-w-xl">
          <span className="medal medal-off">
            <Icon name="store" />
          </span>
          <h2>No impact on {NETWORK.chain.name} yet</h2>
          <p>
            Nothing has been verified on this network.
            {elsewhere ? ` ${elsewhere.count} ${elsewhere.count === 1 ? "impact is" : "impacts are"} on ${elsewhere.name}.` : ""}
          </p>
          {elsewhere && (
            <a href={`/marketplace?network=${elsewhere.key}`} className="btn btn-primary">
              <Icon name="switch" />
              See {elsewhere.name}
            </a>
          )}
          <Link href="/tokenize" className="textlink">
            <Icon name="plus" />
            Tokenize the first impact here
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-7 xl:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="flex flex-col gap-5 lg:sticky lg:top-24" aria-label="Search and filters">
            <div className="flex gap-2">
              <form method="get" action="/marketplace" className="searchbox" role="search">
                <Icon name="search" />
                <input name="q" type="search" defaultValue={filter.q ?? ""} placeholder="Search" aria-label="Search impact by title" enterKeyHint="search" />
                {filter.area && <input type="hidden" name="domain" value={filter.area} />}
                {filter.proof && <input type="hidden" name="proof" value={`P${filter.proof}`} />}
                {filter.country && <input type="hidden" name="country" value={filter.country} />}
                {filter.sdg && <input type="hidden" name="sdg" value={`SDG-${filter.sdg}`} />}
                {filter.partner && <input type="hidden" name="partner" value={filter.partner} />}
                {filter.all && <input type="hidden" name="all" value="1" />}
                {sort !== "new" && <input type="hidden" name="sort" value={sort} />}
              </form>
              <div className="flex gap-2 lg:hidden">
                <CatalogueSheets items={items} filter={filter} sort={sort} facets={{ countries, sdgs, partners: partners.map((p) => ({ slug: p.slug, name: p.name, logoPath: p.logoPath })) }} />
              </div>
            </div>

            <div className="chips-scroll lg:hidden">{areaChips}</div>

            <div className="hidden flex-col gap-5 lg:flex">
              <div>
                <h2 className="label-mono mb-2">Area</h2>
                <div className="chips">{areaChips}</div>
              </div>
              <div>
                <h2 className="label-mono mb-2">Proof level, at least</h2>
                <div className="chips">
                  {[1, 2, 3, 4].map((n) => (
                    <Link
                      key={n}
                      rel="nofollow"
                      href={href({ proof: filter.proof === n ? "" : `P${n}` })}
                      className="chip"
                      aria-current={filter.proof === n ? "true" : undefined}
                      aria-label={`Proof level ${n} or higher`}
                    >
                      {n}
                    </Link>
                  ))}
                </div>
              </div>
              {countries.length > 0 && (
                <div>
                  <h2 className="label-mono mb-2">Place</h2>
                  <div className="chips">
                    {countries.map((c) => (
                      <Link key={c.code} rel="nofollow" href={href({ country: filter.country === c.code ? "" : c.code })} className="chip" aria-current={filter.country === c.code ? "true" : undefined}>
                        <Icon name="pin" />
                        {c.name}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              {partners.length > 0 && (
                <div>
                  <h2 className="label-mono mb-2">Partner</h2>
                  <div className="chips">
                    {partners.length > 1 && (
                      <Link rel="nofollow" href={href({ partner: filter.partner === "any" ? "" : "any" })} className="chip" aria-current={filter.partner === "any" ? "true" : undefined}>
                        Any partner
                      </Link>
                    )}
                    {partners.map((p) => (
                      <Link key={p.slug} rel="nofollow" href={href({ partner: filter.partner === p.slug ? "" : p.slug })} className="chip pchip" aria-current={filter.partner === p.slug ? "true" : undefined}>
                        <PartnerLogo partner={p} size="s" />
                        <span>{p.name}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              {sdgs.length > 0 && (
                <div>
                  <h2 className="label-mono mb-2">UN goals</h2>
                  <div className="chips">
                    {sdgs.map((n) => (
                      <Link key={n} rel="nofollow" href={href({ sdg: filter.sdg === n ? "" : `SDG-${n}` })} className="chip" aria-current={filter.sdg === n ? "true" : undefined}>
                        <span className="sdg sdg-sm" style={{ background: SDG_COLORS[n], color: sdgInk(n) }} aria-hidden="true">
                          {n}
                        </span>
                        {SDG_SHORT[n]}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <h2 className="label-mono mb-2">Editions</h2>
                <div className="chips">
                  <Link rel="nofollow" href={href({ all: false })} className="chip" aria-current={!filter.all ? "true" : undefined}>
                    Can be bought
                  </Link>
                  <Link rel="nofollow" href={href({ all: true })} className="chip" aria-current={filter.all ? "true" : undefined}>
                    Sold out too
                  </Link>
                </div>
              </div>
            </div>
          </aside>

          <section aria-label="Impacts" className="flex min-w-0 flex-col gap-3">
            {chosen && rows.length > 0 && (
              <div className="card pfrom">
                <PartnerLogo partner={chosen} />
                <div>
                  <b>{chosen.name}</b>
                  <span className="label">Showing only impact that came through this partner</span>
                </div>
                <Link href={`/partners/${chosen.slug}`} className="textlink">
                  About this partner
                </Link>
                <Link rel="nofollow" href={href({ partner: "" })} className="chip" aria-label={`Remove the partner filter and show all ${withoutPartner} impacts`}>
                  <Icon name="x" />
                  <span className="max-lg:hidden">Show all {withoutPartner}</span>
                </Link>
              </div>
            )}
            {rows.length === 0 ? (
              <>
                <p className="text-label text-subtle">
                  0 of {all.length} impacts fit{filter.q ? `: “${filter.q}”` : ""}.
                </p>
                <div className="card state">
                  <span className="medal medal-off">
                    <Icon name="search" />
                  </span>
                  <h2>No impact fits yet</h2>
                  <p>
                    {chosen
                      ? chosenMiss
                      : active
                        ? `Nothing${area ? ` in ${AREA_CHIP[area]}` : ""} matches${filter.q ? ` “${filter.q}”` : " these filters"}${filter.proof ? ` at proof level ${filter.proof} or more` : ""}.`
                        : "Every impact on this network is sold out or not on sale."}
                  </p>
                  {chosen && fromChosen > 0 ? (
                    <>
                      <Link rel="nofollow" href={catalogueHref({ partner: chosen.slug })} className="btn btn-primary">
                        Show all from {chosen.name}
                      </Link>
                      <Link href="/marketplace" className="textlink">
                        Clear the search and filters
                      </Link>
                    </>
                  ) : active ? (
                    <Link href="/marketplace" className="btn btn-primary">
                      Clear the search and filters
                    </Link>
                  ) : (
                    <Link rel="nofollow" href={href({ all: true })} className="btn btn-primary">
                      Show sold out too
                    </Link>
                  )}
                  {active && hidden > 0 && (
                    <Link rel="nofollow" href={href({ all: true })} className="textlink">
                      {hidden} more {hidden === 1 ? "is" : "are"} sold out or not on sale
                    </Link>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-col gap-3 2xl:flex-row 2xl:items-center 2xl:justify-between 2xl:gap-4">
                  {legend}
                  <div className="hidden shrink-0 flex-wrap gap-2 lg:flex" role="group" aria-label="Sort">
                    {SORTS.map((s) =>
                      s.key === "iv" && !area ? (
                        <span key={s.key} className="chip chip-locked" aria-disabled="true" title="Choose one area first: areas are not compared">
                          <Icon name="lock" className="ic-sm" />
                          {s.short}
                        </span>
                      ) : (
                        <Link key={s.key} rel="nofollow" href={href({ sort: s.key === "new" ? "" : s.key })} className="chip" aria-current={sort === s.key ? "true" : undefined}>
                          {sort === s.key && <Icon name="sort" />}
                          {s.short}
                        </Link>
                      ),
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2 xl:gap-4">
                  {rows.map((r, i) => (
                    <Fragment key={r.id}>
                      <ListingCard item={r.card} />
                      {shelf.length > 0 && i === phoneAt && (
                        <div className="lg:hidden">
                          <PartnerShelf items={shelf} id="from-partners-phone" />
                        </div>
                      )}
                      {shelf.length > 0 && i === wideAt && (
                        <div className="hidden lg:block xl:col-span-2">
                          <PartnerShelf items={shelf} id="from-partners" />
                        </div>
                      )}
                    </Fragment>
                  ))}
                </div>
                {chosen && (
                  <Link rel="nofollow" href={href({ partner: "" })} className="textlink self-start lg:hidden">
                    <Icon name="store" />
                    See all {withoutPartner} impacts
                  </Link>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
