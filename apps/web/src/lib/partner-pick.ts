// The partner named in the tokenize form, checked against the partners that take impacts. Pure.
import type { OfferedPartner } from "./partner-claim";

/** Why the partner in the form cannot be signed for now, or null. `list` null: not read, so nothing can be shown. */
export function pickProblem(list: OfferedPartner[] | null, partnerId: string, chainId: number): { title: string; body: string } | null {
  if (!partnerId) return null;
  // Nothing is signed that was not shown: without the list there is no name and no split to read.
  if (!list) return { title: "The partner you named is not read yet", body: "Wait a moment, reload the page, or choose No." };
  const p = list.find((x) => x.id === partnerId);
  if (!p || !p.open) return { title: `${p?.name ?? "The partner in your draft"} does not take new impacts now`, body: "Your draft named it. Choose again before you go on." };
  if (p.chainIds && !p.chainIds.includes(chainId)) return { title: `${p.name} records are listed on Celo only`, body: "Switch the network with the button at the top, or choose again." };
  return null;
}
