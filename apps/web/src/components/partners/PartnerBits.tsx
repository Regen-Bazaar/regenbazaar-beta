import Link from "next/link";
import { Emblem } from "../ui/Emblem";
import { Icon } from "../ui/Icon";
import { impactsOnSale, type PublicPartner } from "../../lib/partner-public";
import type { CatalogueRow } from "../../lib/catalogue-load";
import "./partners.css";

type Face = { name: string; logoPath: string | null };

/** The partner's logo; without one, a tile with its first letter. Decorative: the name always stands next to it. */
export function PartnerLogo({ partner, size }: { partner: Face; size?: "s" | "l" }) {
  return (
    <span className={`plogo ${size ? `plogo-${size}` : ""}`} aria-hidden="true">
      {partner.logoPath ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small static file of our own
        <img src={partner.logoPath} alt="" />
      ) : (
        (partner.name.trim()[0] ?? "?").toUpperCase()
      )}
    </span>
  );
}

/** One partner as a tile: who it is, one line and, with `onSale`, its impacts as small emblems with their number. */
export function PartnerCell({
  partner,
  onSale,
  href,
  long = false,
  className = "",
}: {
  partner: PublicPartner;
  onSale?: CatalogueRow[];
  href: string;
  long?: boolean; // "2 impacts on sale" instead of "2 on sale"
  className?: string;
}) {
  return (
    <Link href={href} className={`pcell ${className}`}>
      <span className="pcell-who">
        <PartnerLogo partner={partner} />
        <span>
          <b>{partner.name}</b>
          {partner.description && <span className="label">{partner.description}</span>}
        </span>
      </span>
      {onSale && (
        <span className="pcell-n">
          {onSale.slice(0, 3).map((r) => (
            <Emblem key={r.id} seed={r.card.id} domain={r.card.domain} sdgs={r.card.sdg} />
          ))}
          <span>{long ? impactsOnSale(onSale.length) : `${onSale.length} on sale`}</span>
          <Icon name="chev" />
        </span>
      )}
    </Link>
  );
}
