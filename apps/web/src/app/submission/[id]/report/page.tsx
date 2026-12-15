import { canSeePrivateImpact } from "../../../../lib/impact-access";
import { NotPublic } from "../../../../components/impact/NotPublic";
import Link from "next/link";
import { notFound } from "next/navigation";
import { actionLabel, type IVResultV02 } from "@rb/impact-engine";
import { loadImpact } from "../../../../lib/impact-page";
import { DOMAIN_LABEL, fmt, impactView, physicalText } from "../../../../lib/impact-view";
import { AREA_ICON, dateText, impactFacts } from "../../../../lib/impact-facts";
import { sdgNumbers } from "../../../../lib/sdg";
import { BackLink, CreatorCard, SdgList } from "../../../../components/impact/parts";
import { Icon } from "../../../../components/ui/Icon";

export const dynamic = "force-dynamic";
export const metadata = { title: "Impact creator's description", robots: { index: false } };

type OldLine = { actionType: string; quantity: number; raw: number };

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadImpact(id);
  if (!d) notFound();
  if (!d.isPublic && !(await canSeePrivateImpact(id))) return <NotPublic />;
  const { s } = d;
  const view = impactView(s);
  const iv02 = view.version === "v0.2" ? (s.ivResult as IVResultV02 | null) : null;
  const oldLines = view.version === "v0.1" ? (((s.ivResult as { breakdown?: OldLine[] } | null)?.breakdown ?? []) as OldLine[]) : [];
  const icons = new Map(impactFacts(s.ivResult).map((f) => [f.actionType, f.icon]));
  const tags = (s.frameworkTags as { sdg?: unknown; ebf?: unknown; iris?: unknown } | null) ?? {};
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string").slice(0, 12) : []);

  return (
    <main className="page-wrap flex max-w-3xl flex-col gap-5 py-4 lg:py-8">
      <BackLink href={`/submission/${s.id}`}>Impact page</BackLink>
      <h1 className="text-[1.875rem] lg:text-[2.5rem]">Impact creator&apos;s description</h1>
      <p className="quote">{s.description}</p>
      <CreatorCard name={d.org.name} sub={`wrote this description, ${dateText(s.createdAt)}`} />

      {view.domainScores.length > 0 && (
        <section className="sec">
          <h2>Score by area</h2>
          <div className="tiles">
            {view.domainScores.slice(0, 3).map((a) => (
              <div key={a.domain} className="tile">
                <Icon name={AREA_ICON[a.domain] ?? "seal"} />
                <span className="num">{fmt(a.score)}</span>
                <span className="label">{DOMAIN_LABEL[a.domain] ?? a.domain}</span>
                {physicalText(a.physical, 2) && <span className="label">{physicalText(a.physical, 2)}</span>}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="sec">
        <h2>Score by action</h2>
        <div className="card px-4 py-1">
          {iv02?.breakdown.map((b) => (
            <Link key={b.actionType} href={`/methodology/cards/${b.actionType}`} className="kv">
              <Icon name={icons.get(b.actionType) ?? "seal"} />
              <span>
                <b className="font-semibold">{actionLabel(b.actionType)}</b>
                <span className="label">
                  {fmt(b.units, 2)} {b.scoredUnit}, {b.awStatus === "sourced" ? "sourced weight" : "assumption"}
                </span>
              </span>
              <span className="v inline-flex items-center gap-2">
                {fmt(b.raw, 2)}
                <Icon name="chev" />
              </span>
            </Link>
          ))}
          {oldLines.map((b) => (
            <div key={b.actionType} className="kv">
              <Icon name={icons.get(b.actionType) ?? "seal"} />
              <span>
                <b className="font-semibold">{actionLabel(b.actionType)}</b>
                <span className="label">{fmt(Number(b.quantity) || 0, 2)} claimed</span>
              </span>
              <span className="v">{fmt(Number(b.raw) || 0, 2)}</span>
            </div>
          ))}
          {!iv02?.breakdown.length && !oldLines.length && <p className="py-3 text-meta text-subtle">No scored actions.</p>}
          <div className="kv">
            <Icon name="seal" />
            <span>
              <b className="font-semibold">Impact Value, our index</b>
            </span>
            <span className="v">{fmt(view.iv)}</span>
          </div>
        </div>
        <p className="hint">
          <Icon name="ruler" />
          <span>
            {view.version === "v0.2"
              ? "Each action opens its weight card with the source. Scored with methodology v0.2 and never rescored."
              : "Scored with the earlier methodology v0.1 and never rescored. Its values are on another scale than today's."}
          </span>
        </p>
      </section>

      {(sdgNumbers(tags.sdg).length > 0 || list(tags.iris).length > 0 || list(tags.ebf).length > 0) && (
        <section className="sec">
          <h2 className="!font-serif !text-label text-subtle">UN goals and frameworks</h2>
          <SdgList goals={sdgNumbers(tags.sdg)} />
          {(list(tags.iris).length > 0 || list(tags.ebf).length > 0) && (
            <div className="flex flex-wrap gap-2">
              {list(tags.iris).map((t) => (
                <span key={t} className="tag">
                  IRIS+ {t}
                </span>
              ))}
              {list(tags.ebf).map((t) => (
                <span key={t} className="tag">
                  EBF {t}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      <Link href="/methodology" className="textlink self-start">
        <Icon name="ruler" />
        How impact is scored
      </Link>
    </main>
  );
}
