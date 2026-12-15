// Append-only action log. The site only ever inserts and reads; no route updates or deletes a line.
import { actionLog } from "@rb/db/schema";
import type { DB } from "@rb/db";
import type { Actor } from "./validator-auth";

export type LogAction =
  | "sign_in"
  | "sign_in_refused"
  | "sign_out"
  | "proof_check"
  | "open_impact"
  | "add_note"
  | "set_place_names"
  | "set_proof_level"
  | "set_esm"
  | "approve"
  | "reject"
  | "request_info"
  | "partner_create"
  | "partner_pause"
  | "partner_resume"
  | "partner_close"
  | "partner_reopen"
  | "partner_suspend"
  | "partner_end"
  | "partner_end_ask"
  | "partner_end_cancel"
  | "partner_wallet_request"
  | "partner_profile_update"
  | "partner_profile_withdraw"
  | "partner_profile_approve"
  | "partner_profile_refuse"
  | "partner_wallet_confirm"
  | "partner_wallet_decline"
  | "partner_wallet_cancel"
  | "partner_stop_ask"
  | "partner_detach"
  | "partner_member_add"
  | "partner_member_remove"
  | "partner_invite"
  | "partner_accept"
  | "partner_activate"
  | "application_decide"
  | "validator_add"
  | "validator_remove"
  | "role_change"
  | "first_admin"
  | "withdraw_request"
  | "withdraw_approve"
  | "withdraw_reject"
  | "edition_limit_lift"
  | "sales_switch"
  | "sanctions_hit"
  | "sanctions_stale"
  | "photo_hide"
  | "photo_show"
  | "creator_stop_sales"
  | "creator_resume_sales"
  | "resubmit";

export type LogEntry = {
  action: LogAction;
  objectType?: "impact" | "listing" | "partner" | "validator" | "application" | "wallet" | "network";
  objectId?: string | null;
  before?: unknown;
  after?: unknown;
  note?: string | null;
  error?: string | null; // set = the action failed
  // For lines without a signed-in actor (e.g. a refused sign-in): the wallet that tried.
  wallet?: string | null;
  // The actor's wallet signature on this action (team actions that move money or power).
  signed?: { wallet: string; text: string; message: string; signature: string } | null;
};

function logRow(actor: Actor | null, e: LogEntry) {
  return {
    actorId: actor?.userId ?? null,
    actorWallet: actor?.wallet ?? e.wallet ?? null,
    actorName: actor ? (actor.name ?? (actor.via === "shared" ? "shared access code" : null)) : null,
    action: e.action,
    objectType: e.objectType ?? null,
    objectId: e.objectId ?? null,
    before: e.before === undefined ? null : e.before,
    after: e.after === undefined ? null : e.after,
    note: e.note ? e.note.slice(0, 2000) : null,
    result: e.error ? ("failed" as const) : ("done" as const),
    error: e.error ? e.error.slice(0, 500) : null,
    signed: e.signed ?? null,
  };
}

/** Writes exactly one line. A failing log write never undoes or hides the action itself: it is reported on stderr. */
export async function logAction(db: DB, actor: Actor | null, e: LogEntry): Promise<void> {
  try {
    await db.insert(actionLog).values(logRow(actor, e));
  } catch (err) {
    console.error("action_log write failed", e.action, err instanceof Error ? err.message : err);
  }
}

/**
 * The line of a partner action that tells people something (notices are read from the log), written inside the action's own
 * transaction: if this insert fails the action is rolled back, and a committed action always has its line.
 */
export async function logActionIn(tx: Pick<DB, "insert">, actor: Actor | null, e: LogEntry): Promise<void> {
  await tx.insert(actionLog).values(logRow(actor, e));
}

/** What a route hands to a state change so the change writes its own log line inside its transaction. */
export type Recorder = (tx: Pick<DB, "insert">, r: { before: string; after: string }) => Promise<void>;
