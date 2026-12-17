import { ShareLink } from "../../../../components/profile/ShareLink";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { editionEvents, impactSubmissions, listings, organizations, verifications } from "@rb/db/schema";
import { shareUnits, sumUnits } from "@rb/impact-engine";
import { getDb } from "../../../../lib/db";
import { networkByChainId } from "../../../../lib/networks";
import { tokenGeneration } from "../../../../lib/purchase-record/contracts";
import { plainName } from "../../../../lib/purchase-record/events";
import { retirementFromChain } from "../../../../lib/purchase-record/retirement-live";
import { AutoRefresh } from "../../../../components/AutoRefresh";
import { countryName, proofNumber } from "../../../../lib/impact-facts";
import { fmt, impactView } from "../../../../lib/impact-view";
import { sdgNumbers } from "../../../../lib/sdg";
import { Emblem } from "../../../../components/ui/Emblem";
import { Icon } from "../../../../components/ui/Icon";
import { ProofPips } from "../../../../components/ui/ProofPips";
import { fmtAmount, fmtDate, plural, unitIcon } from "../../../../components/my-impact/data";
import "../../../portfolio/my-impact.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Retirement statement", description: "Editions of a tRWI retired for good, as the chain records them." };

// Public statement of one retirement, read from the purchase record by its transaction. It shows what the chain
// records (how many editions of which impact, when) and no wallet address. The name on a statement is free text that
// any holder can write into the contract, so it never stands as a fact.
export default async function RetiredPage({ params }: { params: Promise<{ chainId: string; tx: string }> }) {
  const { chainId: c, tx } = await params;
  const chainId = Number(c);
  const net = Number.isInteger(chainId) ? networkByChainId(chainId) : undefined;
  if (!net || !/^0x[0-9a-fA-F]{64}$/.test(tx)) notFound();
  const db = await getDb();
  let rows: { tokenContract: string; tokenId: string; amount: string; inNameOf: string | null; blockTime: Date }[] = await db
    .select()
    .from(editionEvents)
    .where(and(eq(editionEvents.chainId, chainId), eq(editionEvents.txHash, tx.toLowerCase()), eq(editionEvents.kind, "retired")));
  // The job writes the row within about a minute. Until then the statement is read from the chain by its transaction.
  if (!rows.length) {
    rows = (await retirementFromChain(chainId, tx)).map((e) => ({ tokenContract: e.tokenContract, tokenId: e.tokenId, amount: e.amount, inNameOf: e.inNameOf, blockTime: e.blockTime ?? new Date() }));
  }
  const explorer = net.chain.blockExplorers?.default.url;
  const txUrl = explorer ? `${explorer}/tx/${tx}` : null;

  if (!rows.length) {
    return (
      <main className="page-wrap max-w-[640px] py-10">
        <div className="card state">
          <span className="medal medal-off">
            <Icon name="clock" />
          </span>
          <b className="text-title font-medium">This statement is not ready yet</b>
          <p className="text-muted">The chain has not shown this transaction yet. This page checks again by itself.</p>
          <AutoRefresh every={5000} times={24} />
          {txUrl && (
            <a href={txUrl} target="_blank" rel="noopener noreferrer" className="textlink">
              <Icon name="link" />
              The transaction on the chain
            </a>
          )}
        </div>
      </main>
    );
  }

  const r = rows[0];
  const editions = rows.reduce((n, x) => n + Number(x.amount), 0);
  const generation = tokenGeneration(chainId, r.tokenContract);
  const [l] = await db
    .select({ l: listings, s: impactSubmissions, orgName: organizations.name })
    .from(listings)
    .innerJoin(impactSubmissions, eq(listings.submissionId, impactSubmissions.id))
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .where(and(eq(listings.chainId, chainId), eq(listings.tokenId, String(r.tokenId)), eq(listings.contractGeneration, generation ?? 3)))
    .limit(1);
  if (!l) notFound();
  const s = l.s;
  const view = impactView(s);
  const units = sumUnits([shareUnits(s.extractedActions, editions / l.l.maxEditions)]);
  const [approved] = await db.select({ at: verifications.createdAt }).from(verifications).where(and(eq(verifications.submissionId, s.id), eq(verifications.decision, "approve"))).limit(1);
  const pct = (100 * editions) / l.l.maxEditions;
  const place = countryName(s.context);
  const proof = proofNumber(view.proofLevel);
  const name = plainName(r.inNameOf);

  return (
    <main className="page-wrap flex max-w-[720px] flex-col gap-5 py-8 md:py-12">
      <article className="card flex flex-col gap-4 p-5" style={{ borderColor: "var(--rb-line-strong)" }}>
        <span className="flex items-center gap-2 text-muted">
          <Icon name="seal" />
          Retirement statement
        </span>
        <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-4">
          <Emblem seed={s.id} domain={s.domain} sdgs={sdgNumbers((s.frameworkTags as { sdg?: unknown } | null)?.sdg)} muted={!!l.l.withdrawnAt} />
          <h1 className="text-[clamp(1.75rem,4vw,2.5rem)] leading-tight">{`${plural(editions, "edition")} retired for good`}</h1>
        </div>
        <p className="text-meta">
          of “{s.title}” by {l.orgName}
        </p>
        {name && (
          <p className="text-meta break-words">
            In the name of “<bdi>{name}</bdi>”, as written by the holder
          </p>
        )}
        <div className="tiles">
          {units[0] && (
            <div className="tile">
              <Icon name={unitIcon(units[0])} />
              <span className="num">{fmtAmount(units[0].amount)}</span>
              <span className="label">{units[0].noun}</span>
            </div>
          )}
          <div className="tile">
            <Icon name="users" />
            <span className="num">{pct.toLocaleString("en-US", { maximumFractionDigits: 2 })}%</span>
            <span className="label">of this impact</span>
          </div>
          <div className="tile">
            <Icon name="seal" />
            <span className="num">{fmt((view.iv * editions) / l.l.maxEditions, 2)}</span>
            <span className="label">Impact Value</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-meta">
          <span className="flex items-center gap-2">
            <Icon name="calendar" />
            {fmtDate(r.blockTime)}
          </span>
          {place && (
            <span className="flex items-center gap-2">
              <Icon name="pin" />
              {place}
            </span>
          )}
        </div>
        {proof > 0 && <ProofPips level={proof} />}
      </article>
      <dl className="card mi-facts">
        {l.l.withdrawnAt && (
          <div className="flex items-center justify-between gap-3 py-3">
            <dt className="flex items-center gap-3">
              <Icon name="clock" />
              This impact was later withdrawn
            </dt>
            <dd>{fmtDate(l.l.withdrawnAt)}</dd>
          </div>
        )}
        {approved && (
          <div className={`flex items-center justify-between gap-3 py-3${l.l.withdrawnAt ? " border-t border-line" : ""}`}>
            <dt className="flex items-center gap-3">
              <Icon name="shield" />
              {l.l.withdrawnAt ? "Was verified by a validator" : "Verified by a validator"}
            </dt>
            <dd>{fmtDate(approved.at)}</dd>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-line py-3">
          <dt className="flex items-center gap-3">
            <Icon name="globe" />
            Network
          </dt>
          <dd>{net.chain.name}</dd>
        </div>
        {txUrl && (
          <div className="flex items-center justify-between gap-3 border-t border-line py-3">
            <dt className="flex items-center gap-3">
              <Icon name="link" />
              Retirement on the chain
            </dt>
            <dd>
              <a href={txUrl} target="_blank" rel="noopener noreferrer" className="textlink">
                open
              </a>
            </dd>
          </div>
        )}
      </dl>
      <Link href={`/submission/${s.id}`} className="btn btn-primary btn-block">
        <Icon name="doc" />
        Open this impact
      </Link>
      <div className="flex justify-center">
        <ShareLink title="A retirement statement on Regen Bazaar" path={`/retired/${chainId}/${tx}`} />
      </div>
      <p className="mi-hint">
        <Icon name="drop" className="ic-sm" />
        Test version. The statement shows what the chain records: how much was retired, of which impact, and when.
      </p>
    </main>
  );
}
