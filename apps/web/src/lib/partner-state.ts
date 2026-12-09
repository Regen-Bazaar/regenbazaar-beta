// The states of a partner and how it moves between them (partner programme 3.1, step 8). Server only.
// Two people acting at once: the row is locked for the move, the second one reads the new state and is refused.
//   active -> closed      no new impacts; sales go on. The owner asks (signed by the owner) or an admin decides.
//   closed -> active      an admin only.
//   active|closed -> suspended   the emergency stop: sales of its impacts stop. Admin only, signed, with a reason.
//   suspended -> active   an admin only (the stop is lifted).
//   active|closed -> ended       for good; listed impacts go on selling and paying the partner. Asked by the owner,
//                                decided by an admin. A suspended partner is not ended directly: ending would open its
//                                sales again, so the stop is lifted first.
// `partners.active` stays true for active, closed and ended, and is false only while suspended, so the purchase route
// reads the same flag as before.
import { and, eq } from "drizzle-orm";
import { moderate } from "@rb/pipeline";
import { partnerRequests, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";
import type { Recorder } from "./action-log";
import { partnerState } from "./partner-public";
import { STATE_REASON_MAX } from "./partner-state-text";

export type Move = "close" | "reopen" | "suspend" | "resume" | "end";
export const MOVES: Move[] = ["close", "reopen", "suspend", "resume", "end"];
export const isMove = (v: unknown): v is Move => typeof v === "string" && (MOVES as string[]).includes(v);

const FROM: Record<Move, ("active" | "closed" | "suspended")[]> = {
  close: ["active"],
  reopen: ["closed"],
  suspend: ["active", "closed"],
  resume: ["suspended"],
  end: ["active", "closed"],
};

/** Why this move is not possible from the partner's present state, or null. */
export function moveError(row: { active: boolean; status: string }, move: Move): string | null {
  if (row.status === "invited" || row.status === "accepted") return "this partner has not been activated yet";
  const state = partnerState(row);
  if (!state) return "this partner has not been activated yet";
  if (state === "ended") return "the partnership has ended; nothing can change it";
  if (FROM[move].includes(state as "active")) return null;
  if (move === "end" && state === "suspended") return "its sales are stopped; resume them first, because ending the partnership puts its impacts back on sale";
  if (move === "close" || move === "suspend") return state === "closed" ? "new impacts are already paused" : state === "suspended" ? "its sales are already stopped" : "this partner cannot be paused now";
  return move === "reopen" ? "new impacts are not paused" : "its sales are not stopped";
}

export interface Mover {
  wallet: string | null;
  name: string | null;
  source: "partner" | "admin";
}

/** The columns a move writes. A move to `active` clears who, when and why. */
export function moveValues(move: Move, by: Mover, reason: string | null, now: Date) {
  const clear = { stateBy: null, stateByName: null, stateAt: null, stateReason: null, stateSource: null };
  const set = { stateBy: by.wallet, stateByName: by.name, stateAt: now, stateReason: reason, stateSource: by.source };
  switch (move) {
    case "close":
      return { status: "closed", active: true, ...set };
    case "suspend":
      return { status: "suspended", active: false, ...set };
    case "end":
      return { status: "ended", active: true, endedAt: now, ...set };
    case "reopen":
    case "resume":
      return { status: "active", active: true, ...clear };
  }
}

export type MoveResult = { ok: true; before: string; after: string } | { ok: false; status: number; error: string };

/** Reads the reason a person typed for a state change: trimmed to one line, length and wording checked. */
export async function cleanReason(raw: unknown, required: boolean): Promise<{ ok: true; reason: string | null } | { ok: false; error: string }> {
  const reason = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!reason) return required ? { ok: false, error: "write the reason" } : { ok: true, reason: null };
  if (reason.length < 5) return { ok: false, error: "the reason is too short" };
  if (reason.length > STATE_REASON_MAX) return { ok: false, error: `keep the reason under ${STATE_REASON_MAX} characters` };
  if (!(await moderate(reason)).allowed) return { ok: false, error: "this reason could not be accepted" };
  return { ok: true, reason };
}

/**
 * Applies one move, only if the partner is in a state the move starts from. An ending also closes the owner's open request.
 */
export async function applyMove(db: DB, partnerId: string, move: Move, by: Mover, reason: string | null, record?: Recorder): Promise<MoveResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(partners).where(eq(partners.id, partnerId)).for("update").limit(1);
    if (!row) return { ok: false as const, status: 404, error: "partner not found" };
    const bad = moveError(row, move);
    if (bad) return { ok: false as const, status: 409, error: bad };
    const now = new Date();
    // The row is locked above, so the state checked is the state changed.
    const [done] = await tx.update(partners).set(moveValues(move, by, reason, now)).where(eq(partners.id, partnerId)).returning({ status: partners.status });
    if (move === "suspend") {
      await tx.update(partnerRequests).set({ status: "done", decidedBy: by.wallet, decidedAt: now }).where(and(eq(partnerRequests.partnerId, partnerId), eq(partnerRequests.kind, "stop"), eq(partnerRequests.status, "open")));
    }
    if (move === "end") {
      await tx.update(partnerRequests).set({ status: "done", decidedBy: by.wallet, decidedAt: now }).where(and(eq(partnerRequests.partnerId, partnerId), eq(partnerRequests.kind, "end"), eq(partnerRequests.status, "open")));
    }
    // The log line is part of the move: both are saved or neither.
    if (record) await record(tx, { before: row.status, after: done.status });
    return { ok: true as const, before: row.status, after: done.status };
  });
}
