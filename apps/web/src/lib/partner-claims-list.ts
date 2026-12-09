// Impacts that name a partner and are not listed with it: what its team sees in the cabinet. Server only; the caller
// has already checked membership.
import { desc, eq, inArray, and } from "drizzle-orm";
import { actionLabel } from "@rb/impact-engine";
import { impactSubmissions, organizations, partners, verifications } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { answersFor, confirmationKind } from "./partner-claim";
import { sentAgainAt } from "./resubmit";
import { sdgNumbers } from "./sdg";

/** ask: waits for the team's answer. no: the team said it is not theirs. without: decided without the partner. */
export type ClaimState = "ask" | "review" | "more" | "no" | "rejected" | "without" | "hold";

export interface CabinetClaim {
  submissionId: string;
  title: string;
  creator: string;
  creatorWallet: string;
  domain: string | null;
  sdgs: number[];
  sentAt: string;
  period: string | null;
  reports: string; // the actions as the creator reports them
  proofLinks: string[];
  state: ClaimState;
  why: string | null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "2 to 28 Nov 2026" within one month, both dates in full otherwise. */
function periodText(from: string, to: string): string | null {
  if (!from || !to || from === to) return from || to || null;
  const [first, ...month] = from.split(" ");
  return to.endsWith(` ${month.join(" ")}`) ? `${first} to ${to}` : `${from} to ${to}`;
}

function reportsOf(actions: unknown): string {
  if (!Array.isArray(actions)) return "";
  return (actions as { actionType?: unknown; quantity?: unknown }[])
    .filter((a) => typeof a.actionType === "string" && typeof a.quantity === "number")
    .map((a) => `${actionLabel(a.actionType as string)}: ${(a.quantity as number).toLocaleString("en-US")}`)
    .join(", ");
}

export async function claimsOf(db: DB, partnerId: string, listedIds: string[]): Promise<CabinetClaim[]> {
  const [p] = await db.select().from(partners).where(eq(partners.id, partnerId)).limit(1);
  if (!p) return [];
  const rows = await db
    .select({ s: impactSubmissions, creator: organizations.name, wallet: organizations.walletAddress })
    .from(impactSubmissions)
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .where(eq(impactSubmissions.claimedPartnerId, partnerId))
    .orderBy(desc(impactSubmissions.createdAt))
    .limit(200);
  const open = rows.filter((r) => !listedIds.includes(r.s.id));
  if (!open.length) return [];
  const answers = await answersFor(db, open.map((r) => r.s));
  const decided = await db
    .select()
    .from(verifications)
    .where(and(inArray(verifications.submissionId, open.map((r) => r.s.id)), inArray(verifications.decision, ["request_info", "reject"])))
    .orderBy(desc(verifications.createdAt));
  const mayAnswer = p.active && (p.status === "active" || p.status === "closed") && confirmationKind(p) === "member";

  const out: CabinetClaim[] = [];
  for (const { s, creator, wallet } of open) {
    const a = answers.get(s.id);
    const request = decided.find((v) => v.submissionId === s.id && v.decision === "request_info");
    let state: ClaimState = "review";
    let why: string | null = null;
    if (a?.answer === "not_ours") [state, why] = ["no", "It went on without a partner"];
    else if (s.status === "rejected") [state, why] = ["rejected", decided.find((v) => v.submissionId === s.id && v.decision === "reject")?.note ?? null];
    else if (s.status === "verified" || s.status === "tokenized") [state, why] = ["without", "It went on without a partner"];
    else if (s.status !== "pending_verification") continue; // not sent yet
    else if (!a && mayAnswer) state = "ask";
    else if (!a && confirmationKind(p) === "member" && !p.active) [state, why] = ["hold", "It waits until your sales open again"];
    else if (!a && confirmationKind(p) === "member" && p.status === "ended") [state, why] = ["without", "The partnership has ended. It goes on without a partner"];
    else if (request) {
      const again = await sentAgainAt(db, s.id);
      if (!again || again < request.createdAt) [state, why] = ["more", request.note];
    }
    const ctx = (s.context ?? {}) as { periodStart?: unknown; periodEnd?: unknown };
    const from = typeof ctx.periodStart === "string" ? day(ctx.periodStart) : "";
    const to = typeof ctx.periodEnd === "string" ? day(ctx.periodEnd) : "";
    out.push({
      submissionId: s.id,
      title: s.title,
      creator,
      creatorWallet: wallet.toLowerCase(),
      domain: s.domain,
      sdgs: sdgNumbers((s.frameworkTags as { sdg?: unknown } | null)?.sdg),
      sentAt: s.createdAt.toISOString(),
      period: periodText(from, to),
      reports: reportsOf(s.extractedActions),
      proofLinks: Array.isArray(s.proofLinks) ? (s.proofLinks as unknown[]).filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 5) : [],
      state,
      why,
    });
  }
  return out.sort((a, b) => Number(b.state === "ask") - Number(a.state === "ask"));
}
