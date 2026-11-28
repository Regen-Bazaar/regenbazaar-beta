import Link from "next/link";
import { notFound } from "next/navigation";
import { formatUnits } from "viem";
import { getDb } from "../../../lib/db";
import { listingPriceUnit } from "../../../lib/networks";
import { loadImpact, shortTitle } from "../../../lib/impact-page";
import { editionLimit, limitFactsFor, type LimitState } from "../../../lib/edition-limit";
import { fmt, impactView } from "../../../lib/impact-view";
import { PROOF_NAME, countryName, dateText, fmtQty, impactFacts, periodText, proofNumber, type Fact } from "../../../lib/impact-facts";
import { sdgNumbers } from "../../../lib/sdg";
import { safeHref } from "../../../lib/safe-link";
import { BuyButton, type BuySummary } from "../../../components/BuyButton";
import { saleSplitBps } from "../../../lib/partner-share";
import { TestTokens } from "../../../components/TestTokens";
import { BackLink, CreatorCard, SdgList, SplitBar } from "../../../components/impact/parts";
import { Emblem } from "../../../components/ui/Emblem";
import { Icon, type IconName } from "../../../components/ui/Icon";
import { Note } from "../../../components/ui/Note";
import { ProofPips } from "../../../components/ui/ProofPips";
import { PlaceMap } from "../../../components/ui/PlaceMap";
import { publicPlace } from "../../../lib/place";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadImpact(id);
  // Pending and rejected impacts stay private: no title or text in link previews.
  if (!d || !d.isPublic) return { title: "Impact", robots: { index: false } };
  const text = d.s.description;
  const description = text.length > 180 ? `${text.slice(0, 177)}…` : text;
  return { title: d.s.title, description, openGraph: { title: d.s.title, description }, twitter: { title: d.s.title, description } };
}

const IMAGE_LINK = /\.(jpe?g|png|webp|gif|avif)$/i;
const LEVEL_ICON: IconName[] = ["link", "link", "camera", "users", "ruler"];

function host(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
}

/** How many marks draw a quantity, and what one mark stands for (1, 2, 5, 10, 20, 50, ...). */
function unitMarks(quantity: number): { marks: number; each: number } {
  if (quantity <= 30) return { marks: Math.max(1, Math.round(quantity)), each: 1 };
  for (let p = 1; p <= 1e12; p *= 10) {
    for (const step of [1, 2, 5]) {
      const each = step * p;
      if (quantity / each <= 30) return { marks: Math.max(1, Math.round(quantity / each)), each };
    }
  }
  return { marks: 30, each: quantity / 30 };
}

export default async function ImpactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadImpact(id);
  if (!d) notFound();
  const { s, NETWORK, listing, partner, otherNet, counts, lastReview } = d;

  const view = impactView(s);
  const facts = impactFacts(s.ivResult);
  const goals = sdgNumbers((s.frameworkTags as { sdg?: unknown } | null)?.sdg);
  const level = proofNumber(view.proofLevel);
  const place = countryName(s.context);
  const period = periodText(s.context);
  const links = (Array.isArray(s.proofLinks) ? (s.proofLinks as unknown[]) : []).map(safeHref).filter((u): u is string => !!u);
  const media = (Array.isArray(s.mediaUris) ? (s.mediaUris as unknown[]) : []).map(safeHref).filter((u): u is string => !!u);
  const isImage = (u: string) => IMAGE_LINK.test(new URL(u).pathname);
  const photos = d.isPublic ? media.filter(isImage) : [];
  const otherMedia = media.filter((u) => !photos.includes(u));

  // Automatic checks of the proof links. Shown only where links were checked; a mark is green only when a
  // checked page really fits the claim.
  const checks = Array.isArray(s.proofChecks) ? (s.proofChecks as { flags?: { code?: string }[] }[]) : [];
  const codes = new Set(checks.flatMap((c) => (Array.isArray(c?.flags) ? c.flags.map((f) => f?.code) : [])));
  const marks: [boolean, string, string][] = [
    [codes.has("date_in_period"), "dates fit", "dates not confirmed"],
    [codes.has("numbers_match"), "numbers fit", "numbers not confirmed"],
    [codes.has("place_match"), "place fits", "place not confirmed"],
  ];

  // Sale state on this network.
  const unit = listing ? listingPriceUnit(NETWORK, listing.contractGeneration) : null;
  const one = listing && unit ? Number(formatUnits(BigInt(listing.pricePerEdition), unit.decimals)) : 0;
  const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const max = listing?.maxEditions ?? 0;
  const bought = counts?.bought ?? null;
  let limit: LimitState | null = null;
  if (listing && NETWORK.primarySaleVersion === 3) {
    try {
      limit = editionLimit(await limitFactsFor(await getDb(), listing.id, new Date()));
    } catch {
      limit = null;
    }
  }
  const cap = limit?.limited ? limit.cap : max;
  const leftNow = bought === null ? null : Math.max(0, cap - bought);
  const later = max - cap;
  const state: "pending" | "rejected" | "withdrawn" | "paused" | "soldout" | "sale" | "elsewhere" | "unlisted" = !d.isPublic
    ? s.status === "rejected"
      ? "rejected"
      : "pending"
    : !listing
      ? otherNet
        ? "elsewhere"
        : "unlisted"
      : listing.withdrawnAt
        ? "withdrawn"
        : !listing.active
          ? "paused"
          : bought !== null && bought >= max
            ? "soldout"
            : "sale";
  const canBuy = state === "sale" && (leftNow === null || leftNow > 0);
  const share = max > 0 ? 100 / max : 0;

  const head = (
    <>
      <BackLink href="/marketplace">Marketplace</BackLink>
      <div>
        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-3.5">
          <Emblem seed={s.id} domain={s.domain} sdgs={goals} muted={state === "withdrawn"} />
          <h1 className="text-[1.625rem] leading-[1.1] [overflow-wrap:anywhere] lg:text-[2rem]">{s.title}</h1>
        </div>
        <div className="facts mt-2.5 text-muted">
          {place && (
            <span className="fact">
              <Icon name="pin" />
              {place}
            </span>
          )}
          {period && (
            <span className="fact">
              <Icon name="calendar" />
              {period}
            </span>
          )}
          {d.isPublic && level > 0 && <ProofPips level={level} />}
          {state === "pending" && (
            <span className="mark mark-warn">
              <Icon name="clock" className="ic-sm" />
              being checked
            </span>
          )}
          {state === "rejected" && (
            <span className="mark mark-bad">
              <Icon name="x" className="ic-sm" />
              not verified
            </span>
          )}
        </div>
      </div>
    </>
  );

  const tiles = facts.length > 0 && (
    <div className="tiles">
      {facts.slice(0, 3).map((f) => (
        <div key={f.actionType} className="tile">
          <Icon name={f.icon} />
          <span className="num">{f.num}</span>
          <span className="label">{f.noun}</span>
        </div>
      ))}
    </div>
  );

  const reportLink = (
    <Link href={`/submission/${s.id}/report`} className="textlink self-start">
      <Icon name="doc" />
      Creator&apos;s report and score by action
    </Link>
  );

  // Not public yet: the page is reachable by its link only (the creator gets it after sending).
  if (state === "pending" || state === "rejected") {
    return (
      <main className="page-wrap flex max-w-3xl flex-col gap-5 py-4 lg:py-8">
        {head}
        {state === "pending" ? (
          <Note title="Not on sale yet">A validator is checking the proof. The result will appear on this page.</Note>
        ) : (
          <Note tone="bad" title="This impact was not verified">
            {lastReview ? dateText(lastReview.createdAt) : ""}
            {lastReview?.note && <span className="quote mt-2 block !text-meta">“{lastReview.note}”</span>}
          </Note>
        )}
        {tiles}
        <p className="hint">
          <Icon name="lock" />
          <span>It is not listed. Only people who have this link see the page until a validator verifies the impact.</span>
        </p>
        {reportLink}
      </main>
    );
  }

  const first = facts[0];
  const drawn = first ? unitMarks(first.quantity) : null;

  const what = (
    <>
      {tiles}
      {first && drawn && (
        <div className="card p-3.5">
          <span className="mb-2 block text-label text-subtle">
            {drawn.each === 1 ? `${first.num} ${first.noun}.` : `Each mark is ${fmtQty(drawn.each)} ${first.noun}.`}
          </span>
          <div className="units" role="img" aria-label={`${first.num} ${first.noun}`}>
            {Array.from({ length: drawn.marks }, (_, i) => (
              <Icon key={i} name={first.icon} />
            ))}
          </div>
        </div>
      )}
      {photos.length > 0 && (
        <div>
          <div className={`gal ${photos.length === 1 ? "gal-1" : photos.length === 2 ? "gal-2" : ""}`}>
            {photos.slice(0, 3).map((u, i) => (
              <a key={u} href={u} target="_blank" rel="noopener noreferrer nofollow ugc">
                {/* eslint-disable-next-line @next/next/no-img-element -- a link the creator gave, shown as it is */}
                <img src={u} alt={`Photo ${i + 1} from the creator`} loading="lazy" referrerPolicy="no-referrer" />
                {i === 2 && photos.length > 3 && <span className="more">+{photos.length - 3} more</span>}
              </a>
            ))}
          </div>
          <p className="hint mt-2">
            <Icon name="camera" />
            <span>Photos the creator gave as links. They are hosted elsewhere.</span>
          </p>
        </div>
      )}
    </>
  );

  // Only the rounded place leaves the server; exact coordinates stay with validators.
  const spot = publicPlace(s.location);
  const map = spot && (
    <PlaceMap
      center={spot}
      mode="area"
      caption={`${place ?? "The place"}, shown within about 1 km`}
      label={`Map: where the work was done${place ? `, ${place}` : ""}`}
      fallback={
        <p className="hint">
          <Icon name="pin" />
          <span>The map did not load. The work was done{place ? ` in ${place}` : ""} near {spot.lat.toFixed(2)}, {spot.lon.toFixed(2)}.</span>
        </p>
      }
    />
  );

  const proof = (
    <>
      <section className="sec">
        <h2>Who checked</h2>
        <div className="card px-3.5 py-1">
          {checks.length > 0 && (
            <div className="ev">
              <span className="icbox">
                <Icon name="search" />
              </span>
              <div>
                <b>Automatic checks</b>
                <div className="checks">
                  {marks.map(([ok, yes, no]) => (
                    <span key={yes} className={ok ? "" : "off"}>
                      <Icon name={ok ? "check" : "minus"} />
                      {ok ? yes : no}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}
          <div className="ev">
            <span className="icbox">
              <Icon name="shield" />
            </span>
            <div>
              <b>Verified by a validator{lastReview?.decision === "approve" ? `, ${dateText(lastReview.createdAt)}` : ""}</b>
              {lastReview?.decision === "approve" && lastReview.note && <span className="label">“{lastReview.note}”</span>}
            </div>
          </div>
        </div>
      </section>

      <section className="sec">
        <h2>Evidence level</h2>
        {level > 0 ? (
          <div className="groups">
            {[
              ["Basic verification", [1, 2]],
              ["Independent confirmation", [3, 4]],
            ].map(([title, levels]) => (
              <div key={title as string}>
                <span className="text-label text-subtle">{title as string}</span>
                <div className="ladder">
                  {(levels as number[]).map((n) => (
                    <div key={n} className={n <= level ? "on" : ""}>
                      <Icon name={LEVEL_ICON[n]} />
                      <b>{n === level ? `${n} · now` : n}</b>
                      {PROOF_NAME[n]}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-meta text-muted">This impact was scored before evidence levels existed. A validator read the report and its links.</p>
        )}
        {(links.length > 0 || otherMedia.length > 0) && (
          <div className="border-t border-line">
            {[...otherMedia.map((u) => [u, "camera", "media from the creator"] as const), ...links.map((u) => [u, "link", "public link from the creator"] as const)].map(
              ([u, icon, label]) => (
                <a key={`${icon}:${u}`} href={u} target="_blank" rel="noopener noreferrer nofollow ugc" className="ev">
                  <span className="icbox">
                    <Icon name={icon} />
                  </span>
                  <div>
                    <b>{host(u)}</b>
                    <span className="label">{label}</span>
                  </div>
                </a>
              ),
            )}
          </div>
        )}
      </section>

      {goals.length > 0 && (
        <section className="sec">
          <h2 className="!font-serif !text-label text-subtle">UN goals this work serves</h2>
          <SdgList goals={goals} />
        </section>
      )}
    </>
  );

  const editions = listing && (
    <section className="sec">
      <h2>{max} editions</h2>
      {max <= 400 && (
        <div className="eds" role="img" aria-label={bought === null ? `${max} editions` : `${bought} of ${max} editions sold`}>
          {Array.from({ length: max }, (_, i) => (
            <i key={i} className={bought !== null && i < bought ? "sold" : i >= cap ? "later" : ""} />
          ))}
        </div>
      )}
      {bought !== null && (
        <div className="keyrow">
          <span>
            <i className="sold" />
            {bought} sold
          </span>
          {state === "paused" || state === "withdrawn" ? (
            <span>
              <i />
              {max - bought} not on sale now
            </span>
          ) : (
            max - bought > 0 && (
              <span>
                <i />
                {leftNow} left{later > 0 ? " now" : ""}
              </span>
            )
          )}
          {later > 0 && (
            <span>
              <i className="later" />
              {later} later
            </span>
          )}
        </div>
      )}
      {limit?.limited && (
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
  );

  const summary: BuySummary | undefined =
    listing && unit
      ? {
          id: s.id,
          name: shortTitle(s.title),
          domain: s.domain,
          sdgs: goals,
          price: `${money(one)} ${unit.symbol}`,
          symbol: unit.symbol,
          creator: d.org.name,
          creatorGets: `${((one * saleSplitBps(partner?.feeBps ?? 0).creator) / 10_000).toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} ${unit.symbol}`,
          facts: facts.filter((f) => f.quantity / max >= 1).slice(0, 3).map((f) => ({ icon: f.icon, num: fmtQty(f.quantity / max), noun: f.noun })),
        }
      : undefined;
  // A share is shown in whole things only: "0.1 teachers" says nothing.
  const shareFacts = max > 0 ? facts.filter((f) => f.quantity / max >= 1).slice(0, 2) : [];
  const scaled = (f: Fact) => `${fmtQty(f.quantity / max)} ${f.short.slice(f.num.length + 1)}`;

  const buy = listing && unit && (
    <>
      {state === "withdrawn" && (
        <Note tone="bad" title={`Withdrawn on ${dateText(listing.withdrawnAt)}`}>
          {listing.withdrawnReason || "A validator found the claim false."} Editions already bought stay in their buyers&apos; wallets, marked as withdrawn. It is no longer sold.
        </Note>
      )}
      {state === "paused" && (
        <div className="card quest !border-[color:var(--color-gold)]">
          <span className="medal">
            <Icon name="pause" />
          </span>
          <div>
            <b>{d.underReview ? "Sales paused: under review" : "Sales paused"}</b>
            <span className="label">
              Editions already bought stay with their buyers.{d.underReview ? " This page will say how the review ended." : ""}
            </span>
          </div>
        </div>
      )}
      {state === "soldout" && (
        <>
          <div className="card quest">
            <span className="medal">
              <Icon name="check" />
            </span>
            <div>
              <b>Sold out</b>
              <span className="label">All {max} editions are bought. The creator was paid at each purchase.</span>
              <span className="bar mt-2 block" aria-hidden="true">
                <i style={{ width: "100%" }} />
              </span>
            </div>
          </div>
          <Link href="/marketplace" className="btn btn-primary btn-block">
            <Icon name="store" />
            See impact you can buy
          </Link>
        </>
      )}
      {state === "sale" && (
        <div className="card buycard">
          <div className="flex items-end justify-between gap-3">
            <div>
              <span className="block text-label text-subtle">Editions</span>
              <span className="mt-1.5 block font-semibold tabular-nums">1 of {max}</span>
            </div>
            <div className="text-right">
              <span className="block text-label text-subtle">You pay</span>
              <div className="num mt-2">
                {money(one)} <span className="font-serif text-meta text-subtle">{unit.symbol}</span>
              </div>
            </div>
          </div>
          {leftNow === 1 && (
            <Note title="This is the last edition">After it the impact is sold out and stays on this page.</Note>
          )}
          {shareFacts.length > 0 && (
            <div className="border-y border-line py-3">
              <span className="text-label text-subtle">One edition is {share.toLocaleString("en-US", { maximumFractionDigits: 2 })}% of this impact</span>
              <div className="facts mt-1.5">
                {shareFacts.map((f) => (
                  <span key={f.actionType} className="fact">
                    <Icon name={f.icon} />
                    {scaled(f)}
                  </span>
                ))}
              </div>
            </div>
          )}
          <SplitBar partner={partner} amount={{ value: one, digits: 4 }} />
          <div className="flex flex-wrap justify-between gap-x-4 text-label text-subtle">
            <span>
              All {max} editions: {money(one * max)} {unit.symbol}
            </span>
            <span>Impact Value {fmt(view.iv)}</span>
          </div>
          {canBuy ? (
            <div className="hidden lg:block">
              <BuyButton listingId={listing.id} label="Buy 1 edition" className="" summary={summary} />
            </div>
          ) : (
            <button type="button" className="btn btn-block hidden lg:inline-flex" disabled>
              No edition is available now
            </button>
          )}
          {NETWORK.saleCurrency.testMint && <TestTokens link />}
        </div>
      )}
    </>
  );

  const aside = (
    <>
      {state === "elsewhere" && otherNet && (
        <Note title={`This impact is on ${otherNet.chain.name}`}>
          You are on {NETWORK.chain.name}. Price and editions left are shown after switching.
          <a href={`/submission/${s.id}?network=${otherNet.key}`} className="btn btn-secondary btn-sm mt-3">
            <Icon name="switch" />
            Switch network
          </a>
        </Note>
      )}
      {state === "unlisted" && <Note title="Verified, not on sale yet">It is not listed on {NETWORK.chain.name} yet.</Note>}
      {editions}
      {buy}
      <CreatorCard name={d.org.name} sub={`${d.org.verifiedImpacts} verified ${d.org.verifiedImpacts === 1 ? "impact" : "impacts"}`} />
      <div className="flex flex-col">
        {reportLink}
        {listing && (
          <>
            <Link href={`/submission/${s.id}/price`} className="textlink self-start">
              <Icon name="ruler" />
              How the price is set
            </Link>
            <Link href={`/submission/${s.id}/record`} className="textlink self-start">
              <Icon name="link" />
              On-chain record and token details
            </Link>
          </>
        )}
      </div>
    </>
  );

  return (
    <main className="page-wrap py-4 lg:py-8">
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-7">
        <div className="flex min-w-0 flex-col gap-5">
          {head}
          {what}
          {map}
          {proof}
        </div>
        <aside className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-24">{aside}</aside>
      </div>

      {listing && unit && (state === "sale" || state === "paused") && (
        <div className="buybar">
          <div>
            <span className="price">
              {money(one)} <small>{unit.symbol}</small>
            </span>
            <span className="label">
              {state === "paused" ? "for one edition" : leftNow === 1 ? "the last edition" : leftNow !== null && later > 0 ? `1 edition, ${leftNow} left now` : "1 edition"}
            </span>
          </div>
          {state === "paused" ? (
            <button type="button" className="btn" disabled>
              <Icon name="pause" />
              Sales paused
            </button>
          ) : canBuy ? (
            <BuyButton listingId={listing.id} label="Buy 1 edition" className="shrink-0" summary={summary} />
          ) : (
            <button type="button" className="btn" disabled>
              None available now
            </button>
          )}
        </div>
      )}
    </main>
  );
}
