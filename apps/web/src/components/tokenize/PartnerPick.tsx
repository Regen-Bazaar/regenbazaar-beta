"use client";

// "Did this impact come through a partner?" The choice is part of the report the creator signs, so the split with the
// partner is shown here and again before signing.
import { Icon } from "../ui/Icon";
import { PartnerLogo } from "../partners/PartnerBits";
import { SplitBar } from "../impact/parts";
import { bpsToPercent, saleSplitBps } from "../../lib/partner-share";
import type { OfferedPartner } from "../../lib/partner-claim";

/** Why the partner in the form cannot be signed for now, or null. `list` null: not read yet. */
export function pickProblem(list: OfferedPartner[] | null, partnerId: string, chainId: number): { title: string; body: string } | null {
  if (!list || !partnerId) return null;
  const p = list.find((x) => x.id === partnerId);
  if (!p || !p.open) return { title: `${p?.name ?? "The partner in your draft"} does not take new impacts now`, body: "Your draft named it. Choose again before you go on." };
  if (p.chainIds && !p.chainIds.includes(chainId)) return { title: `${p.name} records are listed on Celo only`, body: "Switch the network with the button at the top, or choose again." };
  return null;
}

const noun = (p: OfferedPartner) => p.workNoun ?? "record";

export function PartnerPick({ list, value, chainId, onChange }: { list: OfferedPartner[] | null; value: string; chainId: number; onChange: (id: string) => void }) {
  const open = (list ?? []).filter((p) => p.open);
  const problem = pickProblem(list, value, chainId);
  if (!list || (!open.length && !value)) return null;
  const chosen = problem ? null : (open.find((p) => p.id === value) ?? null);
  const option = (id: string, on: boolean, face: React.ReactNode, name: string, line: string, off = false) => (
    <button key={id || "none"} type="button" role="radio" aria-checked={on} className={`opt ${on ? "opt-on" : ""} ${off ? "opt-locked" : ""}`} disabled={off} onClick={() => onChange(id)}>
      {face}
      <span>
        <b>{name}</b>
        {line && <span className="label">{line}</span>}
      </span>
      {on ? <Icon name="check" /> : <span />}
    </button>
  );
  return (
    <div className="card tk-box ptok">
      <h2>Did this impact come through a partner?</h2>
      {problem && (
        <div className="note" role="alert">
          <Icon name="pause" />
          <div>
            <b>{problem.title}</b>
            {problem.body}
          </div>
        </div>
      )}
      <div className="popt" role="radiogroup" aria-label="Partner">
        {option(
          "",
          !value,
          <span className="icbox">
            <Icon name="x" />
          </span>,
          "No",
          "",
        )}
        {open.map((p) => {
          const off = !!p.chainIds && !p.chainIds.includes(chainId);
          const line = off ? `for ${noun(p)}s, listed on Celo only` : p.kind === "machine" ? `for ${noun(p)}s recorded there` : "for work done with them";
          return option(p.id, chosen?.id === p.id, <PartnerLogo partner={p} />, p.name, line, off);
        })}
      </div>
      {!problem && (
        <div className="psplit">
          <span>Each sale pays</span>
          <SplitBar creator="You" partner={chosen ? { name: "Partner", feeBps: chosen.feeBps } : null} />
        </div>
      )}
      {chosen && (
        <p className="hint !mt-0">
          <Icon name={chosen.kind === "machine" ? "link" : "chat"} />
          <span>
            {chosen.kind === "machine"
              ? `Add the link to your ${noun(chosen)} on the Proof step. If we cannot find it there, your impact goes on without a partner and you get ${bpsToPercent(saleSplitBps(0).creator)}.`
              : `We ask them after you send. If they say no, your impact goes on without a partner and you get ${bpsToPercent(saleSplitBps(0).creator)}.`}
          </span>
        </p>
      )}
    </div>
  );
}
