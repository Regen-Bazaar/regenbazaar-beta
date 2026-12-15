import Link from "next/link";
import { Icon } from "../ui/Icon";
import { bpsToPercent, saleSplitBps } from "../../lib/partner-share";
import { SDG_COLORS, SDG_SHORT, sdgInk } from "../../lib/sdg";

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="backlink">
      <Icon name="back" />
      {children}
    </Link>
  );
}

/** Goal squares, each with its name. */
export function SdgList({ goals }: { goals: number[] }) {
  if (!goals.length) return null;
  return (
    <div className="sdgs">
      {goals.map((n) => (
        <a key={n} href={`https://sdgs.un.org/goals/goal${n}`} target="_blank" rel="noopener noreferrer" title={`UN Sustainable Development Goal ${n}`}>
          <span className="sdg" style={{ background: SDG_COLORS[n], color: sdgInk(n) }} aria-hidden="true">
            {n}
          </span>
          {SDG_SHORT[n]}
        </a>
      ))}
    </div>
  );
}

export const SPLIT_COLORS = { creator: "var(--rb-ok)", partner: "var(--rb-partner)", platform: "var(--color-gold)" };

/**
 * Where a payment goes, as the sale contract pays it in the same transaction.
 * With `amount` the legend shows amounts of one payment, otherwise shares.
 */
export function SplitBar({ partner, amount, creator = "Impact creator" }: { partner: { name: string; feeBps: number } | null; amount?: { value: number; digits: number }; creator?: string }) {
  const split = saleSplitBps(partner?.feeBps ?? 0);
  const parts = [
    { key: "creator" as const, name: amount ? "Impact creator receives" : creator, bps: split.creator },
    ...(partner && split.partner > 0 ? [{ key: "partner" as const, name: partner.name, bps: split.partner }] : []),
    { key: "platform" as const, name: "Regen Bazaar", bps: split.platform },
  ];
  const show = (bps: number) =>
    amount ? ((amount.value * bps) / 10_000).toLocaleString("en-US", { minimumFractionDigits: amount.digits, maximumFractionDigits: amount.digits }) : bpsToPercent(bps);
  return (
    <div>
      <div className="split" aria-hidden="true">
        {parts.map((p) => (
          <i key={p.key} style={{ flex: p.bps, background: SPLIT_COLORS[p.key] }} />
        ))}
      </div>
      <div className="legend mt-2">
        {parts.map((p) => (
          <span key={p.key}>
            <i className="dot" style={{ background: SPLIT_COLORS[p.key], border: p.key === "platform" ? "1px solid var(--rb-accent)" : undefined }} />
            {p.name} <b>{show(p.bps)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

export function CreatorCard({ name, sub, href }: { name: string; sub: string; href?: string }) {
  const inner = (
    <>
      <span className="face" aria-hidden="true">
        {(name.trim()[0] ?? "?").toUpperCase()}
      </span>
      <div>
        <b>{name}</b>
        <span className="label">{sub}</span>
      </div>
      {href ? <Icon name="chev" /> : <span />}
    </>
  );
  return href ? (
    <Link href={href} className="card person">
      {inner}
    </Link>
  ) : (
    <div className="card person">{inner}</div>
  );
}
