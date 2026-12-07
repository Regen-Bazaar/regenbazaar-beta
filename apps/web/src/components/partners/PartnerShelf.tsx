import Link from "next/link";
import { PartnerCell } from "./PartnerBits";
import type { CatalogueRow } from "../../lib/catalogue-load";
import type { PublicPartner } from "../../lib/partner-public";

/** "From partners", inside the catalogue list: a place, not a rank. The order of the list stays as it is. */
export function PartnerShelf({ items, id }: { items: { partner: PublicPartner; onSale: CatalogueRow[] }[]; id: string }) {
  const one = items.length === 1;
  return (
    <section className={`pshelf ${one ? "pshelf-1" : ""}`} aria-labelledby={id}>
      <div className="pshelf-top">
        <h2 id={id}>From partners</h2>
        <Link href="/partners" className="textlink">
          {one ? "About partners" : "All partners"}
        </Link>
        <p className="pnote">Checked by the same validators, with the same proof levels.</p>
      </div>
      <div className={`pcells ${one ? "pcells-1" : ""}`}>
        {items.map(({ partner, onSale }) => (
          <PartnerCell key={partner.id} partner={partner} onSale={onSale} href={`/marketplace?partner=${partner.slug}`} />
        ))}
      </div>
    </section>
  );
}
