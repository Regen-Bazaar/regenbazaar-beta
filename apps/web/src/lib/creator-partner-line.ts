// What a creator reads about the partner they named (or have) on one impact. Pure.
import { bpsToPercent, saleSplitBps } from "./partner-share";

export interface PartnerLine {
  name: string;
  logoPath: string | null;
  tone: "" | "ok" | "no";
  title: string;
  text: string;
}

export interface PartnerFacts {
  partner: { name: string; logoPath: string | null; feeBps: number; status: string; active: boolean; endedAt: Date | null; stateReason?: string | null };
  listed: { withPartner: boolean } | null; // null: not listed
  rejected: boolean;
  answer: { answer: string; at: Date; reason: string | null } | null;
}

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function partnerLine({ partner: p, listed, rejected, answer }: PartnerFacts): PartnerLine | null {
  const line = (tone: PartnerLine["tone"], title: string, text: string): PartnerLine => ({ name: p.name, logoPath: p.logoPath, tone, title, text });
  const alone = bpsToPercent(saleSplitBps(0).creator);
  const stopped = !p.active || p.status === "suspended";
  if (listed?.withPartner) {
    if (p.status === "ended") return line("", `Your partner left${p.endedAt ? ` on ${day(p.endedAt)}` : ""}`, "Your impact goes on selling, and the split stays the same");
    if (stopped) {
      const why = p.stateReason ? `“${p.stateReason.replace(/[.\s]+$/, "")}.” ` : "";
      return line("no", "Your partner's sales are stopped", `${why}Regen Bazaar is checking the partner. Sales open again when the check is closed`);
    }
    return line("ok", "Your partner confirmed this impact", `${p.name}${answer ? `, ${day(answer.at)}` : ""}. It gets ${bpsToPercent(p.feeBps)} of each sale`);
  }
  if (answer?.answer === "not_ours") {
    const why = answer.reason ? `“${answer.reason.replace(/[.\s]+$/, "")}.” ` : "";
    return line("no", "Your partner did not confirm this impact", `${why}It ${listed ? "went" : "goes"} on without a partner, and you get ${alone} of each sale`);
  }
  if (listed) return line("", "This impact has no partner", `It was listed without ${p.name}. You get ${alone} of each sale`);
  if (rejected) return null;
  if (p.status === "ended") return line("no", "Your partner has left", "A validator verifies your impact without a partner");
  if (stopped || p.status !== "active") return line("no", "Your partner takes no new impacts now", "A validator waits for it, or verifies your impact without a partner");
  if (answer?.answer === "ours") return line("ok", "Your partner confirmed this impact", `${p.name}, ${day(answer.at)}`);
  return line("", "Waiting for your partner to confirm", p.name);
}
