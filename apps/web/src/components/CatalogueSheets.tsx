"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "./ui/Icon";
import { Sheet } from "./ui/Sheet";
import { PartnerLogo } from "./partners/PartnerBits";
import type { PartnerTag } from "../lib/partner-public";
import { SORTS, catalogueHref, filterItems, type CatFilter, type CatItem, type SortKey } from "../lib/catalogue";
import { SDG_COLORS, SDG_SHORT, sdgInk } from "../lib/sdg";

export interface CatalogueFacets {
  countries: { code: string; name: string }[];
  sdgs: number[];
  partners: PartnerTag[];
}

/** Phone only: the "Filters" and "Sort" buttons of the search row and the two sheets they open. */
export function CatalogueSheets({
  items,
  filter,
  sort,
  facets,
}: {
  items: CatItem[];
  filter: CatFilter;
  sort: SortKey;
  facets: CatalogueFacets;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"" | "filters" | "sort">("");
  const [draft, setDraft] = useState<CatFilter>(filter);
  const on = [filter.proof, filter.country, filter.sdg, filter.partner, filter.all].filter(Boolean).length;
  const count = filterItems(items, draft).length;
  const href = (f: CatFilter, s: SortKey) =>
    catalogueHref({ q: f.q, domain: f.area, proof: f.proof ? `P${f.proof}` : "", country: f.country, sdg: f.sdg ? `SDG-${f.sdg}` : "", partner: f.partner, all: f.all, sort: s === "new" ? "" : s });
  const toggle = <K extends keyof CatFilter>(k: K, v: CatFilter[K]) => setDraft((d) => ({ ...d, [k]: d[k] === v ? undefined : v }));

  return (
    <>
      <button
        type="button"
        className="namedbtn"
        onClick={() => {
          setDraft(filter);
          setOpen("filters");
        }}
      >
        <Icon name="sliders" />
        Filters{on > 0 ? ` (${on})` : ""}
      </button>
      <button type="button" className="namedbtn" onClick={() => setOpen("sort")}>
        <Icon name="sort" />
        Sort
      </button>

      <Sheet open={open === "filters"} onClose={() => setOpen("")} title="Filters" stickyHead={facets.partners.length > 0}>
        <div>
          <p className="label-mono mb-2">Proof level, at least</p>
          <div className="chips">
            {[1, 2, 3, 4].map((n) => (
              <button key={n} type="button" className="chip" aria-pressed={draft.proof === n} aria-label={`Proof level ${n} or higher`} onClick={() => toggle("proof", n)}>
                {n}
              </button>
            ))}
          </div>
        </div>
        {facets.countries.length > 0 && (
          <div>
            <p className="label-mono mb-2">Place</p>
            <div className="chips">
              {facets.countries.map((c) => (
                <button key={c.code} type="button" className="chip" aria-pressed={draft.country === c.code} onClick={() => toggle("country", c.code)}>
                  <Icon name="pin" />
                  {c.name}
                </button>
              ))}
            </div>
          </div>
        )}
        {facets.partners.length > 0 && (
          <div>
            <p className="label-mono mb-2">Partner</p>
            <div className="chips">
              {facets.partners.length > 1 && (
                <button type="button" className="chip" aria-pressed={draft.partner === "any"} onClick={() => toggle("partner", "any")}>
                  Any partner
                </button>
              )}
              {facets.partners.map((p) => (
                <button key={p.slug} type="button" className="chip pchip" aria-pressed={draft.partner === p.slug} onClick={() => toggle("partner", p.slug)}>
                  <PartnerLogo partner={p} size="s" />
                  <span>{p.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {facets.sdgs.length > 0 && (
          <div>
            <p className="label-mono mb-2">UN goals</p>
            <div className="chips">
              {facets.sdgs.map((n) => (
                <button key={n} type="button" className="chip" aria-pressed={draft.sdg === n} onClick={() => toggle("sdg", n)}>
                  <span className="sdg sdg-sm" style={{ background: SDG_COLORS[n], color: sdgInk(n) }} aria-hidden="true">
                    {n}
                  </span>
                  {SDG_SHORT[n]}
                </button>
              ))}
            </div>
          </div>
        )}
        <div>
          <p className="label-mono mb-2">Editions</p>
          <div className="chips">
            <button type="button" className="chip" aria-pressed={!draft.all} onClick={() => setDraft((d) => ({ ...d, all: undefined }))}>
              Can be bought
            </button>
            <button type="button" className="chip" aria-pressed={!!draft.all} onClick={() => setDraft((d) => ({ ...d, all: true }))}>
              Sold out too
            </button>
          </div>
        </div>
        <button
          type="button"
          className={`btn btn-primary btn-block ${facets.partners.length > 0 ? "psheet-go" : ""}`}
          onClick={() => {
            setOpen("");
            router.push(href(draft, sort));
          }}
        >
          Show {count} {count === 1 ? "impact" : "impacts"}
        </button>
        <button
          type="button"
          className="textlink justify-center"
          onClick={() => {
            setOpen("");
            router.push(href({ q: filter.q, area: filter.area }, sort));
          }}
        >
          Clear all
        </button>
      </Sheet>

      <Sheet open={open === "sort"} onClose={() => setOpen("")} title="Sort">
        {SORTS.map((s) => {
          const locked = s.key === "iv" && !filter.area;
          const inner = (
            <>
              <span className="icbox">
                <Icon name={s.icon} />
              </span>
              <span>
                <b>{s.label}</b>
                {locked ? <span className="label">choose one area first: areas are not compared</span> : "hint" in s ? <span className="label">{s.hint}</span> : null}
              </span>
              {locked ? <Icon name="lock" /> : sort === s.key ? <Icon name="check" /> : <span />}
            </>
          );
          return locked ? (
            <div key={s.key} className="opt opt-locked" aria-disabled="true">
              {inner}
            </div>
          ) : (
            <Link key={s.key} rel="nofollow" href={href(filter, s.key)} className="opt" aria-current={sort === s.key ? "true" : undefined} onClick={() => setOpen("")}>
              {inner}
            </Link>
          );
        })}
      </Sheet>
    </>
  );
}
