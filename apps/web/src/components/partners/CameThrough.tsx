import Link from "next/link";
import { PartnerLogo } from "./PartnerBits";
import { Icon } from "../ui/Icon";
import type { PublicPartner } from "../../lib/partner-public";
import { dateText } from "../../lib/impact-facts";

/** The partner's own record of this work, when the site holds one. */
export interface SourceRecord {
  href: string;
  explorer: string; // "Celoscan"
}

/** Impact page: where this impact came from and what the partner checked. Not a part of the proof level. */
export function CameThrough({ partner, record, onSale }: { partner: PublicPartner; record: SourceRecord | null; onSale: boolean }) {
  return (
    <section className="sec" aria-labelledby="came">
      <h2 id="came">Came through {partner.name}</h2>
      <div className="card px-3.5 py-1">
        <Link href={`/partners/${partner.slug}`} className="ev ev-go">
          <PartnerLogo partner={partner} />
          <div>
            <b>About {partner.name}</b>
            {partner.description && <span className="label">{partner.description}</span>}
          </div>
          <Icon name="chev" />
        </Link>
        {record && (
          <a href={record.href} target="_blank" rel="noopener noreferrer" className="ev ev-go">
            <span className="icbox">
              <Icon name="link" />
            </span>
            <div>
              <b>Verified by {partner.name}</b>
              <span className="label">Its verifier approved the photos. Open the record on {record.explorer}</span>
            </div>
            <Icon name="out" />
          </a>
        )}
        {partner.state === "ended" ? (
          <div className="ev">
            <span className="icbox">
              <Icon name="calendar" />
            </span>
            <div>
              <b>{partner.endedAt ? `Partner until ${dateText(partner.endedAt)}` : "No longer a partner"}</b>
              <span className="label">
                {onSale ? `This impact stays on sale, and ${partner.name} still gets its share.` : `This impact came through ${partner.name} while it was a partner.`}
              </span>
            </div>
          </div>
        ) : (
          !record &&
          partner.checksText && (
            <div className="ev">
              <span className="icbox">
                <Icon name="eye" />
              </span>
              <div>
                <b>What {partner.name} checks</b>
                <span className="label">{partner.checksText}</span>
              </div>
            </div>
          )
        )}
      </div>
    </section>
  );
}
