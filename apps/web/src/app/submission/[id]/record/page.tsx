import { notFound } from "next/navigation";
import { loadImpact, shortTitle } from "../../../../lib/impact-page";
import { tokenInstanceUrl } from "../../../../lib/networks";
import { dateText, proofNumber } from "../../../../lib/impact-facts";
import { BackLink } from "../../../../components/impact/parts";
import { CopyButton } from "../../../../components/ui/CopyButton";
import { Icon } from "../../../../components/ui/Icon";

export const dynamic = "force-dynamic";
export const metadata = { title: "On-chain record", robots: { index: false } };

const short = (v: string, head = 14, tail = 8) => (v.length > head + tail + 3 ? `${v.slice(0, head)}…${v.slice(-tail)}` : v);

export default async function RecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadImpact(id);
  if (!d || !d.isPublic || !d.listing) notFound();
  const { s, listing, NETWORK, counts, lastReview } = d;
  const level = proofNumber(s.proofLevel);
  const ipfs = listing.metadataUri.startsWith("ipfs://") ? listing.metadataUri.slice("ipfs://".length) : null;
  const history: string[] = [
    `${dateText(s.createdAt)}, sent by the creator`,
    ...(lastReview?.decision === "approve" ? [`${dateText(lastReview.createdAt)}, verified${level ? ` at proof level ${level}` : " by a validator"}`] : []),
    `${dateText(listing.createdAt)}, listed, ${listing.maxEditions} editions`,
    ...(counts?.firstBoughtAt ? [`${dateText(counts.firstBoughtAt)}, first edition bought`] : []),
    ...(listing.withdrawnAt ? [`${dateText(listing.withdrawnAt)}, withdrawn`] : []),
  ];

  return (
    <main className="page-wrap flex max-w-3xl flex-col gap-5 py-4 lg:py-8">
      <BackLink href={`/submission/${s.id}`}>{shortTitle(s.title)}</BackLink>
      <h1 className="text-[1.875rem] lg:text-[2.5rem]">On-chain record</h1>

      <div className="card grid grid-cols-[52px_minmax(0,1fr)] items-center gap-3 p-3">
        <span className={`medal ${listing.withdrawnAt ? "medal-off" : ""}`}>
          <Icon name={listing.withdrawnAt ? "alert" : "shield"} />
        </span>
        <div>
          <b className="block font-semibold leading-tight">
            {listing.withdrawnAt ? `Withdrawn on ${dateText(listing.withdrawnAt)}` : `Verified and listed on ${NETWORK.chain.name}`}
          </b>
          <span className="text-label text-subtle">{dateText(listing.createdAt)}. One impact lives on one network.</span>
        </div>
      </div>

      <section className="sec">
        <h2>Token</h2>
        <div className="card px-4 py-1">
          <div className="kv">
            <Icon name="grid" />
            <span>tRWI</span>
            <span className="v">#{String(listing.tokenId)}</span>
          </div>
          <div className="kv">
            <Icon name="list" />
            <span>Editions</span>
            <span className="v">{counts ? `${counts.bought} of ${listing.maxEditions} bought` : `${listing.maxEditions} in all`}</span>
          </div>
          {counts && (
            <div className="kv">
              <Icon name="seal" />
              <span>Retired in a buyer&apos;s name</span>
              <span className="v">{counts.retired}</span>
            </div>
          )}
        </div>
        <a href={tokenInstanceUrl(NETWORK, listing.tokenId)} target="_blank" rel="noopener noreferrer" className="textlink self-start">
          <Icon name="link" />
          Token in the block explorer
        </a>
        {counts?.bought === 0 && <p className="hint -mt-2">The token appears there after the first edition is bought.</p>}
      </section>

      <section className="sec">
        <h2>
          Record <small>technical</small>
        </h2>
        <div className="card px-4 py-1">
          <div className="kv !grid-cols-[minmax(0,1fr)_auto]">
            <span>
              <span className="label">Record ID</span>
              <span className="break-all" title={listing.easUid}>
                {short(listing.easUid)}
              </span>
            </span>
            <CopyButton value={listing.easUid} label="record ID" />
          </div>
          <div className="kv !grid-cols-[minmax(0,1fr)_auto]">
            <span>
              <span className="label">Report and picture (IPFS)</span>
              <span className="break-all" title={listing.metadataUri}>
                {short(listing.metadataUri, 18, 6)}
              </span>
            </span>
            <span className="flex gap-2">
              {ipfs && (
                <a href={`/api/ipfs/${encodeURIComponent(ipfs)}`} target="_blank" rel="noopener noreferrer" className="iconbtn" aria-label="Open the stored report" title="Open">
                  <Icon name="eye" />
                </a>
              )}
              <CopyButton value={listing.metadataUri} label="IPFS address" />
            </span>
          </div>
          <div className="kv !grid-cols-[minmax(0,1fr)_auto]">
            <span>
              <span className="label">Sale contract</span>
              <span className="break-all" title={NETWORK.primarySale}>
                {short(NETWORK.primarySale, 8, 6)}
              </span>
            </span>
            <CopyButton value={NETWORK.primarySale} label="sale contract address" />
          </div>
        </div>
        <p className="hint">
          <Icon name="lock" />
          <span>The record cannot be edited. A withdrawn impact is marked on the record, never deleted.</span>
        </p>
      </section>

      <section className="sec">
        <h2>History</h2>
        <ul className="timeline">
          {history.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}
