import Link from "next/link";
import { notFound } from "next/navigation";
import { formatUnits } from "viem";
import { PROOF_LEVELS, computePriceV02, type CostDeclaration, type ProofLevel } from "@rb/impact-engine";
import { loadImpact, shortTitle } from "../../../../lib/impact-page";
import { listingPriceUnit } from "../../../../lib/networks";
import { fmt, impactView } from "../../../../lib/impact-view";
import { PROOF_NAME, proofNumber } from "../../../../lib/impact-facts";
import { sdgNumbers } from "../../../../lib/sdg";
import { BackLink, SplitBar } from "../../../../components/impact/parts";
import { Emblem } from "../../../../components/ui/Emblem";
import { Icon, type IconName } from "../../../../components/ui/Icon";

export const dynamic = "force-dynamic";
export const metadata = { title: "How the price is set", robots: { index: false } };

const LEVEL_ICON: IconName[] = ["link", "link", "camera", "users", "ruler"];
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function PricePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadImpact(id);
  // The price exists once the impact is listed on this network.
  if (!d || !d.isPublic || !d.listing) notFound();
  const { s, listing, NETWORK } = d;
  const view = impactView(s);
  const unit = listingPriceUnit(NETWORK, listing.contractGeneration);
  const one = Number(formatUnits(BigInt(listing.pricePerEdition), unit.decimals));
  const total = one * listing.maxEditions;
  const amount = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });

  // The factors are shown only when the same rule gives the stored price again; a price is never re-derived.
  const cost = ((s.context as { cost?: CostDeclaration } | null)?.cost ?? null) as CostDeclaration | null;
  const stored = listing.priceUsd != null ? Number(listing.priceUsd) : null;
  const calc = view.version === "v0.2" && stored !== null ? computePriceV02(view.iv, view.proofLevel, cost, listing.maxEditions) : null;
  const factors = calc && stored !== null && Math.abs(calc.totalUsd - stored) < 0.01 ? calc : null;
  const level = proofNumber(view.proofLevel);
  const higher = factors
    ? (PROOF_LEVELS.filter((p) => proofNumber(p) >= level && proofNumber(p) > 0) as ProofLevel[])
        .map((p) => ({ n: proofNumber(p), price: computePriceV02(view.iv, p, cost, listing.maxEditions) }))
        .filter((x) => x.price)
    : [];

  return (
    <main className="page-wrap flex max-w-3xl flex-col gap-5 py-4 lg:py-8">
      <BackLink href={`/submission/${s.id}`}>{shortTitle(s.title)}</BackLink>
      <h1 className="text-[1.875rem] lg:text-[2.5rem]">How the price is set</h1>
      <div className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-3">
        <Emblem seed={s.id} domain={s.domain} sdgs={sdgNumbers((s.frameworkTags as { sdg?: unknown } | null)?.sdg)} />
        <div>
          <b className="block font-semibold leading-tight">{s.title}</b>
          <span className="text-label text-subtle">all {listing.maxEditions} editions</span>
        </div>
      </div>

      <div className="card px-4 py-1">
        <div className="kv !grid-cols-[minmax(0,1fr)_auto]">
          <span>
            <b className="font-semibold">Impact Value</b>
            <span className="label">what was done, the main weight</span>
          </span>
          <span className="v">{fmt(view.iv)}</span>
        </div>
        {factors && (
          <>
            <div className="kv !grid-cols-[minmax(0,1fr)_auto]">
              <span>
                <b className="font-semibold">Proof level {level} of 4</b>
                <span className="label">keeps {Math.round(factors.p * 100)}% of the full price</span>
                <span className="bar mt-2 block" aria-hidden="true">
                  <i style={{ width: `${Math.round(factors.p * 100)}%` }} />
                </span>
              </span>
              <span className="v">{Math.round(factors.p * 100)}%</span>
            </div>
            <div className="kv !grid-cols-[minmax(0,1fr)_auto]">
              <span>
                <b className="font-semibold">What the work took</b>
                <span className="label">
                  {factors.costUsd ? `${usd(factors.costUsd)} of time and money; can add up to half` : "no costs declared; they can add up to half"}
                </span>
              </span>
              <span className="v">+{((factors.e - 1) * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%</span>
            </div>
          </>
        )}
        <div className="border-t border-line py-3">
          <span className="text-label text-subtle">All {listing.maxEditions} editions</span>
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="num">
              {amount(total)} <span className="font-serif text-meta text-subtle">{unit.symbol}</span>
            </span>
            <span className="text-meta tabular-nums">one edition {amount(one)}</span>
          </div>
        </div>
      </div>
      {!factors && (
        <p className="hint">
          <Icon name="ruler" />
          <span>This impact was priced with {listing.priceModelVersion ?? "the earlier price rule"}: Impact Value times a fixed rate. Its price does not change.</span>
        </p>
      )}

      {higher.length > 1 && (
        <section className="sec">
          <h2>With stronger proof</h2>
          <div className="card px-4 py-1">
            {higher.map((x) => (
              <div key={x.n} className="kv">
                <Icon name={LEVEL_ICON[x.n]} />
                <span>{x.n === level ? `Level ${x.n}, now` : `Level ${x.n}, ${PROOF_NAME[x.n].toLowerCase()}`}</span>
                <span className="v">{usd(x.price!.totalUsd)}</span>
              </div>
            ))}
          </div>
          <p className="hint">
            <Icon name="shield" />
            <span>A validator sets the level. The same impact with stronger evidence has a higher price for all {listing.maxEditions} editions.</span>
          </p>
        </section>
      )}

      <section className="sec">
        <h2>Where the payment goes</h2>
        <SplitBar partner={d.partner} />
        <p className="hint">
          <Icon name="wallet" />
          <span>Paid in the same transaction as your purchase.</span>
        </p>
      </section>

      <Link href="/methodology" className="textlink self-start">
        <Icon name="ruler" />
        The full method, with weights and sources
      </Link>
    </main>
  );
}
