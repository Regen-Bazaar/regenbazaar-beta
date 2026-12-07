import Link from "next/link";
import { Emblem } from "./ui/Emblem";
import { Icon } from "./ui/Icon";
import { ProofPips } from "./ui/ProofPips";
import { PartnerLogo } from "./partners/PartnerBits";
import { fmt } from "../lib/impact-view";
import type { PartnerTag } from "../lib/partner-public";
import type { Fact } from "../lib/impact-facts";

export interface ListingCardData {
  id: string;
  cover?: string | null; // id of the creator's cover photo, when there is a visible one
  title: string;
  domain: string | null;
  sdg: number[];
  place: string | null;
  iv: number;
  v02: boolean;
  facts: Fact[];
  proof: number; // 0 = scored before proof levels
  price: { amount: string; symbol: string } | null; // one edition
  state: "sale" | "soldout" | "paused" | "withdrawn" | "unlisted";
  gives?: string | null; // "+0.24 Environment": points one edition gives
  partner?: PartnerTag | null; // where the impact came from; says nothing about its proof
}

const STATE_TEXT: Record<Exclude<ListingCardData["state"], "sale">, string> = {
  soldout: "Sold out",
  paused: "Sales paused",
  withdrawn: "Withdrawn",
  unlisted: "Not on sale yet",
};

/** Catalogue card. The whole card opens the impact page; buying happens there. */
export function ListingCard({ item }: { item: ListingCardData }) {
  const iv = (
    <span className="ivchip" title={item.v02 ? "Impact Value, our index inside one area" : "Impact Value, scored with the earlier method"}>
      IV {fmt(item.iv)}
      {item.v02 ? "" : ", earlier method"}
    </span>
  );
  const via = item.partner && (
    <span className="via">
      <PartnerLogo partner={item.partner} size="s" />
      <span>via {item.partner.name}</span>
    </span>
  );
  // The IV chip stands on the first line under the title that can hold it: the place, the partner, or the facts.
  const ivBelow = !item.place && !via;
  return (
    <Link href={`/submission/${item.id}`} className="card lrow">
      {item.cover ? (
        <span className="emblem cover" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element -- our own public copy, already resized */}
          <img src={`/api/media/${item.cover}`} alt="" loading="lazy" />
        </span>
      ) : (
        <Emblem seed={item.id} domain={item.domain} sdgs={item.sdg} muted={item.state === "withdrawn"} />
      )}
      <div>
        <h3>{item.title}</h3>
        {item.place && (
          <div className="flex items-start justify-between gap-1.5">
            <span className="place">
              <Icon name="pin" />
              {item.place}
            </span>
            {iv}
          </div>
        )}
        {via &&
          (item.place ? (
            via
          ) : (
            <div className="flex items-start justify-between gap-1.5">
              {via}
              {iv}
            </div>
          ))}
        {(item.facts.length > 0 || ivBelow) && (
          // The chip moves under the facts when both do not fit (a long chip on a narrow phone).
          <div className={`flex items-start justify-between gap-1.5 ${ivBelow ? "flex-wrap" : ""}`}>
            <div className="facts">
              {item.facts.slice(0, 2).map((f) => (
                <span key={f.actionType} className="fact">
                  <Icon name={f.icon} />
                  {f.short}
                </span>
              ))}
            </div>
            {ivBelow && iv}
          </div>
        )}
        <div className="lrow-foot">
          {item.proof > 0 ? <ProofPips level={item.proof} /> : <span className="text-label text-subtle">Verified by a validator</span>}
          {item.state === "sale" && item.price ? (
            <span className="price">
              {item.price.amount} <small>{item.price.symbol}</small>
            </span>
          ) : (
            <span className={`mark ${item.state === "withdrawn" ? "mark-bad" : "mark-warn"}`}>{STATE_TEXT[item.state as keyof typeof STATE_TEXT] ?? "Not on sale yet"}</span>
          )}
        </div>
        {item.gives && (
          <span className="mt-1 flex items-center gap-1.5 text-label text-subtle">
            <Icon name="trophy" className="ic-sm" />
            gives you {item.gives} points per edition
          </span>
        )}
      </div>
    </Link>
  );
}

/** Loading placeholder with the card's own shape. */
export function ListingCardSkeleton() {
  return (
    <div className="card lrow" aria-hidden="true">
      <span className="skel aspect-square w-full" />
      <div>
        <span className="skel h-5 w-11/12" />
        <span className="skel h-4 w-7/12" />
        <span className="skel h-4 w-5/12" />
        <span className="skel mt-1 h-5 w-full" />
      </div>
    </div>
  );
}
