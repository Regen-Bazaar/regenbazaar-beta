import Link from "next/link";
import { submissionInScope } from "../../lib/network-scope";
import { and, countDistinct, eq, inArray, sql } from "drizzle-orm";
import { impactSubmissions, listings } from "@rb/db/schema";
import { getDb } from "../../lib/db";
import { currentNetwork } from "../../lib/network-server";
import { DEFAULT_NETWORK_KEY, enabledNetworks, getNetwork } from "../../lib/networks";
import { loadCatalogue } from "../../lib/catalogue-load";
import { sortItems } from "../../lib/catalogue";
import { AREA_CHIP, AREA_ICON, fmtQty, impactFacts } from "../../lib/impact-facts";
import { ListingCard } from "../../components/ListingCard";
import { SplitBar } from "../../components/impact/parts";
import { PartnerCell, PartnerLogo } from "../../components/partners/PartnerBits";
import { publicPartners } from "../../lib/partners";
import { STANDARD_PARTNER_BPS, listedPartners } from "../../lib/partner-public";
import { safeHref } from "../../lib/safe-link";
import { Icon, type IconName } from "../../components/ui/Icon";
import "./home.css";
import { notHidden } from "../../lib/hidden-impacts";

export const metadata = { alternates: { canonical: "/" } };

export const dynamic = "force-dynamic";

const HOW: [IconName, string, string][] = [
  ["sprout", "Do", "the work on the ground"],
  ["camera", "Show", "the proof"],
  ["shield", "Verified", "by a validator"],
  ["wallet", "Sold", "impact creator is paid at once"],
];

const STEPS: [IconName, string][] = [
  ["text", "Tell"],
  ["list", "Check"],
  ["pin", "Place"],
  ["camera", "Proof"],
  ["wallet", "Costs"],
  ["seal", "Send"],
];

const LEGEND = "Price is for one edition. IV is Impact Value, our index inside one area.";

export default async function Home() {
  const NETWORK = await currentNetwork();
  const db = await getDb();
  const all = await loadCatalogue(db, NETWORK);
  const buyable = sortItems(
    all.filter((r) => r.buyable),
    "new",
  );
  const fresh = buyable.slice(0, 3);
  const partners = listedPartners(await publicPartners(db));
  const one = partners.length === 1 ? partners[0] : null;
  const site = safeHref(one?.website);

  // Counters: every verified impact on the test networks, counted as it is. Units of different kinds of work
  // are never added together: each tile is one kind, and the four kinds shown are those most impacts report.
  const verified = await db
    .select({ orgId: impactSubmissions.orgId, ivResult: impactSubmissions.ivResult })
    .from(impactSubmissions)
    .where(and(inArray(impactSubmissions.status, ["verified", "tokenized"]), notHidden(), submissionInScope(NETWORK, getNetwork(DEFAULT_NETWORK_KEY).chain.id)));
  const kinds = new Map<string, { icon: IconName; noun: string; total: number; impacts: number }>();
  for (const v of verified) {
    for (const f of impactFacts(v.ivResult)) {
      const k = kinds.get(f.actionType) ?? { icon: f.icon, noun: f.noun, total: 0, impacts: 0 };
      k.total += f.quantity;
      k.impacts += 1;
      kinds.set(f.actionType, k);
    }
  }
  const topKinds = [...kinds.entries()].sort((a, b) => b[1].impacts - a[1].impacts || a[0].localeCompare(b[0])).slice(0, 4);
  const counts: { icon: IconName; num: string; label: string }[] = [
    { icon: "shield", num: verified.length.toLocaleString("en-US"), label: verified.length === 1 ? "verified impact" : "verified impacts" },
    { icon: "users", num: new Set(verified.map((v) => v.orgId)).size.toLocaleString("en-US"), label: "impact creators" },
    ...topKinds.map(([, k]) => ({ icon: k.icon, num: fmtQty(k.total), label: k.noun })),
  ];

  // Nothing can be bought here: point to the network that has the most.
  let elsewhere: { key: string; name: string; count: number } | null = null;
  if (fresh.length === 0) {
    const perChain = await db
      .select({ chainId: listings.chainId, n: countDistinct(listings.submissionId) })
      .from(listings)
      .where(and(eq(listings.active, true), sql`${listings.withdrawnAt} is null`))
      .groupBy(listings.chainId);
    for (const n of enabledNetworks()) {
      const c = Number(perChain.find((x) => x.chainId === n.chain.id)?.n ?? 0);
      if (n.key !== NETWORK.key && c > (elsewhere?.count ?? 0)) elsewhere = { key: n.key, name: n.chain.name, count: c };
    }
  }

  const hero = (
    <div className="hm-hero">
      <h1>You buy impact that already happened</h1>
      <p>The money goes straight to the people who created it, and they put it into the next piece of work.</p>
      <div className="hm-cta">
        <Link href="/marketplace" className="btn btn-primary">
          <Icon name="store" />
          Buy impact
        </Link>
        <Link href="/tokenize" className="btn btn-secondary">
          <Icon name="plus" />
          Tokenize my impact
        </Link>
      </div>
      <div className="facts text-muted">
        <span className="fact">
          <Icon name="grid" />
          100 editions per impact
        </span>
        <span className="fact">
          <Icon name="shield" />
          proof checked first
        </span>
        <span className="fact">
          <Icon name="drop" />
          test version, no real money
        </span>
      </div>
    </div>
  );

  const empty = (
    <div className="card state">
      <span className="medal medal-off">
        <Icon name="globe" />
      </span>
      <h2>Nothing is listed on {NETWORK.chain.name} yet</h2>
      <p>
        Each impact lives on one network.
        {elsewhere ? ` ${elsewhere.count} ${elsewhere.count === 1 ? "impact is" : "impacts are"} on ${elsewhere.name}.` : ""}
      </p>
      {elsewhere && (
        <a rel="nofollow" href={`/marketplace?network=${elsewhere.key}`} className="btn btn-secondary">
          <Icon name="switch" />
          See {elsewhere.name}
        </a>
      )}
      <Link href="/tokenize" className="textlink">
        <Icon name="plus" />
        Tokenize the first impact here
      </Link>
    </div>
  );

  const cards = fresh.map((r) => <ListingCard key={r.id} item={{ ...r.card, gives: null }} />);

  return (
    <main className="page-wrap hm">
      <div className="hm-top">
        {hero}
        {/* Desktop: the newest impacts sit beside the headline. */}
        <div className="hm-fan" aria-label="New on the marketplace">
          {fresh.length > 0 ? (
            <>
              {cards}
              <p className="text-label text-subtle">
                {LEGEND}{" "}
                <Link href="/marketplace" className="link">
                  See all {buyable.length}
                </Link>
              </p>
            </>
          ) : (
            empty
          )}
        </div>
      </div>

      <section className="sec hm-how" aria-labelledby="hm-how">
        <h2 id="hm-how">How it works</h2>
        <ol className="hm-steps">
          {HOW.map(([icon, title, text]) => (
            <li key={title}>
              <span className="icbox">
                <Icon name={icon} />
              </span>
              <span>
                <b>{title}</b>
                {text}
              </span>
            </li>
          ))}
        </ol>
        <p className="hint">
          <Icon name="check" />
          Nothing is minted until someone buys. One impact lives on one network and is never counted twice.
        </p>
      </section>

      {/* Phone: the newest impacts follow "How it works". */}
      <section className="sec hm-fresh" aria-labelledby="hm-fresh">
        {fresh.length > 0 ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <h2 id="hm-fresh">New on the marketplace</h2>
              <Link href="/marketplace" className="textlink">
                See all {buyable.length}
              </Link>
            </div>
            <p className="text-label text-subtle">{LEGEND}</p>
            <div className="flex flex-col gap-2.5">{cards}</div>
          </>
        ) : (
          <>
            <h2 id="hm-fresh" className="sr-only">
              New on the marketplace
            </h2>
            {empty}
          </>
        )}
      </section>

      <div className="hm-paths">
        <section className="card hm-path" aria-labelledby="hm-own">
          <h2 id="hm-own">I want to own impact</h2>
          <p className="text-label text-subtle">A collection, badges and a level in each of six areas</p>
          <ul className="hm-six">
            {(Object.keys(AREA_CHIP) as (keyof typeof AREA_CHIP)[]).map((d) => (
              <li key={d}>
                <Link rel="nofollow" href={`/marketplace?domain=${d}`}>
                  <span className="medal medal-off">
                    <Icon name={AREA_ICON[d]} />
                  </span>
                  {AREA_CHIP[d]}
                </Link>
              </li>
            ))}
          </ul>
          <Link href="/marketplace" className="textlink">
            <Icon name="store" />
            See the marketplace
          </Link>
        </section>
        <section className="card hm-path" aria-labelledby="hm-did">
          <h2 id="hm-did">I did the work</h2>
          <p className="text-label text-subtle">Paid on every sale, in the same transaction. Six short steps, saved as a draft.</p>
          <ol className="hm-six">
            {STEPS.map(([icon, label]) => (
              <li key={label}>
                <span>
                  <span className="medal medal-off">
                    <Icon name={icon} />
                  </span>
                  {label}
                </span>
              </li>
            ))}
          </ol>
          <Link href="/tokenize" className="textlink">
            <Icon name="text" />
            Start with step one
          </Link>
        </section>
      </div>

      {one && (
        <section className="card hm-partner" aria-labelledby="hm-partner">
          <div className="hm-partner-who">
            {one.logoPath ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={one.logoPath} alt="" width={56} height={56} loading="lazy" />
            ) : (
              <PartnerLogo partner={one} />
            )}
            <div>
              <h2 id="hm-partner">First partner: {one.name}</h2>
              {(one.intro ?? one.description) && <p>{one.intro ?? one.description}</p>}
            </div>
          </div>
          <div className="hm-partner-split">
            <p>{one.workNoun ? `When a ${one.name} ${one.workNoun} is sold` : "When impact from a partner is sold"}</p>
            <SplitBar partner={{ name: one.name, feeBps: one.feeBps }} />
          </div>
          {site && (
            <a href={site} target="_blank" rel="noopener noreferrer" className="textlink">
              <Icon name="globe" />
              Visit {one.name}
            </a>
          )}
        </section>
      )}
      {partners.length > 1 && (
        <section className="card hm-several" aria-labelledby="hm-partner">
          <div className="hm-top2">
            <div>
              <h2 id="hm-partner">Partners</h2>
              <p>Apps and organisations whose users, members or volunteers did the work.</p>
            </div>
            <div className="psplit">
              <span>When impact from a partner is sold</span>
              <SplitBar partner={{ name: "Partner", feeBps: STANDARD_PARTNER_BPS }} />
            </div>
          </div>
          <div className="pcells">
            {partners.map((p) => (
              <PartnerCell key={p.id} partner={p} href={`/partners/${p.slug}`} />
            ))}
          </div>
          <div className="hm-links">
            <Link href="/partners" className="textlink">
              <Icon name="users" />
              All partners
            </Link>
            <Link href="/partners/apply" className="textlink">
              <Icon name="plus" />
              Become a partner
            </Link>
          </div>
        </section>
      )}

      <section className="sec hm-counts" aria-labelledby="hm-done">
        <h2 id="hm-done">
          Done so far <small>test data, all networks</small>
        </h2>
        <ul className="hm-tiles">
          {counts.map((c) => (
            <li key={c.label} className="tile">
              <Icon name={c.icon} />
              <span className="num">{c.num}</span>
              <span className="label">{c.label}</span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
