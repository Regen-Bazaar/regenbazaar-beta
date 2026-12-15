// Withdraw a false claim (owner decision 27.11.2026, contract-revision.md 5.5 point 2): a validator files a
// request with a reason; only an admin approves or rejects; every step goes to the action log. On approval the
// impact is marked withdrawn on TRWIV4 and its attestation is revoked in EAS, then the listing is closed.
// Revision 4 networks only: on today's contracts there is nothing on-chain to withdraw, so requests are refused.
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import { externalCleanups, listings, withdrawalRequests } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { logAction } from "./action-log";
import { NotSentError } from "./chain-errors";
import { networkByChainId, type Network } from "./networks";
import { contractGenerationOf } from "./revision4";
import { siteUrl } from "./site";
import { cancelVouchers } from "./voucher-cancel";
import type { Actor } from "./validator-auth";
import type { SignedAction } from "./action-signature";
import { isUuid } from "./uuid";

type Hex = `0x${string}`;

export const REASON_MIN = 10;
export const REASON_MAX = 2000;
// An approval attempt holds the request this long; longer than the two chain steps with their receipt waits.
export const CLAIM_LEASE_MS = 10 * 60_000;

/** Chain steps, split so a sent transaction's hash is saved before its receipt is awaited. Null = already done. */
export interface ChainOps {
  /** Sends throw NotSentError when they fail before anything reaches the network. */
  sendWithdraw(net: Network, easUid: Hex, reasonURI: string): Promise<Hex | null>;
  sendRevoke(net: Network, easUid: Hex): Promise<Hex | null>;
  waitForTx(net: Network, hash: Hex): Promise<"success" | "reverted">;
  /** Read-only: is this step already in place on-chain (impact withdrawn / attestation revoked)? */
  isDone(net: Network, easUid: Hex, step: "withdraw" | "revoke"): Promise<boolean>;
}

class LostClaim extends Error {}

export type Result = { status: number; body: Record<string, unknown> };
const fail = (status: number, error: string): Result => ({ status, body: { error } });

type ListingRow = typeof listings.$inferSelect;

/** The revision 4 network a listing is sold on, or why it has none. */
function revision4Network(l: ListingRow, resolve: (chainId: number) => Network | undefined): Network | string {
  const net = resolve(l.chainId);
  if (!net) return "listing network not supported";
  const generation = contractGenerationOf(net);
  if (generation < 4 || l.contractGeneration !== generation) {
    return `withdrawing a false claim is available on contract revision 4 and later only (${net.chain.name} is not switched yet)`;
  }
  return net;
}

/** Whether a false claim on this listing can be withdrawn on its network. */
export const canWithdraw = (l: ListingRow, resolve: (chainId: number) => Network | undefined = networkByChainId) => typeof revision4Network(l, resolve) !== "string";

export async function fileRequest(
  db: DB,
  actor: Actor,
  input: { listingId: unknown; reason: unknown },
  resolve: (chainId: number) => Network | undefined = networkByChainId,
  cancel: (net: Network, tokenId: string) => Promise<unknown> = cancelVouchers,
): Promise<Result> {
  if (typeof input.listingId !== "string" || !isUuid(input.listingId)) return fail(422, "listingId is required");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return fail(422, `reason must be ${REASON_MIN} to ${REASON_MAX} characters`);
  const [l] = await db.select().from(listings).where(eq(listings.id, input.listingId)).limit(1);
  if (!l) return fail(404, "listing not found");
  if (l.withdrawnAt) return fail(409, "already withdrawn");
  const net = revision4Network(l, resolve);
  if (typeof net === "string") return fail(409, net);
  const [open] = await db
    .select({ id: withdrawalRequests.id })
    .from(withdrawalRequests)
    .where(and(eq(withdrawalRequests.listingId, l.id), inArray(withdrawalRequests.status, ["open", "approving"])))
    .limit(1);
  if (open) return fail(409, "a withdrawal request for this listing is already open");
  let r: typeof withdrawalRequests.$inferSelect;
  let paused = false;
  try {
    // Sales stand still while the request is open: the listing is paused in the same step (only if it was on sale; a
    // pause by the creator or by Regen Bazaar stays what it was). A rejection puts the sale back.
    r = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(withdrawalRequests)
        .values({ listingId: l.id, requestedBy: actor.userId, requestedWallet: actor.wallet, reason })
        .returning();
      const stopped = await tx
        .update(listings)
        .set({ active: false, pausedByRequestAt: new Date() })
        .where(and(eq(listings.id, l.id), eq(listings.active, true), isNull(listings.withdrawnAt)))
        .returning({ id: listings.id });
      paused = stopped.length > 0;
      return row;
    });
  } catch (e) {
    // withdrawal_requests_one_open_idx: another validator filed at the same moment. Any other error is not a duplicate.
    const c = e as { code?: string; message?: string; cause?: { code?: string; message?: string } };
    const dup = c.code === "23505" || c.cause?.code === "23505" || /one_open_idx|duplicate key/i.test(`${c.message ?? ""} ${c.cause?.message ?? ""}`);
    if (!dup) throw e;
    return fail(409, "a withdrawal request for this listing is already open");
  }
  await logAction(db, actor, { action: "withdraw_request", objectType: "listing", objectId: l.id, after: { requestId: r.id, status: "open" }, note: reason });
  if (paused) await cancel(net, l.tokenId); // generation 5: permissions already signed stop working; others skip this
  return { status: 201, body: { ok: true, request: r } };
}

export async function decideRequest(
  db: DB,
  actor: Actor,
  requestId: string,
  input: { decision: unknown; note: unknown; signed?: SignedAction | null },
  chain: ChainOps,
  resolve: (chainId: number) => Network | undefined = networkByChainId,
): Promise<Result> {
  if (actor.role !== "admin") return fail(403, "admin role required"); // defence in depth; the route checks too
  const decision = input.decision;
  if (decision !== "approve" && decision !== "reject") return fail(422, "decision must be approve or reject");
  const note = typeof input.note === "string" ? input.note.slice(0, REASON_MAX) : null;
  const [r] = await db.select().from(withdrawalRequests).where(eq(withdrawalRequests.id, requestId)).limit(1);
  if (!r) return fail(404, "request not found");
  if (r.status !== "open" && !(decision === "approve" && r.status === "approving")) return fail(409, `request is already ${r.status}`);
  // Whoever asked cannot be the one who decides (owner decision 07.12.2026). Matched by account and by wallet, so the
  // same person under a re-added account is still refused.
  const own = (!!actor.userId && r.requestedBy === actor.userId) || (!!actor.wallet && r.requestedWallet?.toLowerCase() === actor.wallet.toLowerCase());
  if (own) return fail(403, "you asked for this withdrawal; another admin has to decide it");
  const [l] = await db.select().from(listings).where(eq(listings.id, r.listingId)).limit(1);
  if (!l) return fail(404, "listing not found");

  if (decision === "reject") {
    // Only an untouched request can be rejected: once approval started, the chain steps must be finished.
    const done = await db.transaction(async (tx) => {
      const rows = await tx
        .update(withdrawalRequests)
        .set({ status: "rejected", decidedBy: actor.userId, decidedAt: new Date(), decisionNote: note })
        .where(and(eq(withdrawalRequests.id, r.id), eq(withdrawalRequests.status, "open")))
        .returning({ id: withdrawalRequests.id });
      if (rows.length === 0) return rows;
      // The sale the request paused comes back, unless the creator stopped it too (their Stop stays until they resume).
      await tx
        .update(listings)
        .set({ active: true })
        .where(and(eq(listings.id, l.id), isNotNull(listings.pausedByRequestAt), isNull(listings.pausedByCreatorAt), isNull(listings.withdrawnAt)));
      await tx.update(listings).set({ pausedByRequestAt: null }).where(eq(listings.id, l.id));
      return rows;
    });
    if (done.length === 0) return fail(409, "request is no longer open");
    await logAction(db, actor, { action: "withdraw_reject", objectType: "listing", objectId: l.id, before: { requestId: r.id, status: "open" }, after: { status: "rejected" }, note, signed: input.signed ?? null });
    return { status: 200, body: { ok: true, status: "rejected" } };
  }

  const net = revision4Network(l, resolve);
  if (typeof net === "string") return fail(409, net);
  // Exclusive claim before any irreversible step: one attempt at a time holds the lease; from here the request
  // can only end as approved. A failed attempt releases the lease so a retry can start at once.
  const token = randomUUID();
  const now0 = new Date();
  const staleBefore = new Date(now0.getTime() - CLAIM_LEASE_MS);
  const claimed = await db
    .update(withdrawalRequests)
    .set({ status: "approving", decidedBy: actor.userId, claimToken: token, claimedAt: now0 })
    .where(
      and(
        eq(withdrawalRequests.id, r.id),
        or(
          eq(withdrawalRequests.status, "open"),
          and(eq(withdrawalRequests.status, "approving"), or(isNull(withdrawalRequests.claimedAt), lt(withdrawalRequests.claimedAt, staleBefore))),
        ),
      ),
    )
    .returning({ withdrawTx: withdrawalRequests.withdrawTx, revokeTx: withdrawalRequests.revokeTx });
  if (claimed.length === 0) return fail(409, "another admin is finishing this withdrawal; try again in a few minutes");
  const mine = and(eq(withdrawalRequests.id, r.id), eq(withdrawalRequests.claimToken, token));
  const easUid = l.easUid as Hex;
  let withdrawTx: Hex | null = claimed[0].withdrawTx as Hex | null;
  let revokeTx: Hex | null = claimed[0].revokeTx as Hex | null;
  // Every progress write is fenced by the claim token and renews the lease; if another attempt took over, this one
  // stops before its next chain call.
  const save = async (patch: Partial<typeof withdrawalRequests.$inferInsert>) => {
    const rows = await db.update(withdrawalRequests).set({ ...patch, claimedAt: new Date() }).where(mine).returning({ id: withdrawalRequests.id });
    if (rows.length === 0) throw new LostClaim();
  };
  // One chain step: reuse a saved hash (a retry only waits for it), otherwise send, save the hash at once, then wait.
  // True while a transaction may be out on the network without its hash saved: then the lease is kept on failure,
  // so no retry can send again before it expires.
  let unsavedSend = false;
  const step = async (saved: Hex | null, send: () => Promise<Hex | null>, field: "withdrawTx" | "revokeTx"): Promise<Hex> => {
    let hash = saved;
    const name = field === "withdrawTx" ? "withdraw" : "revoke";
    if (!hash) {
      await save({}); // still the holder, lease renewed for this step
      unsavedSend = true;
      let sent: Hex | null;
      try {
        sent = await send();
      } catch (e) {
        if (e instanceof NotSentError) unsavedSend = false; // refused before broadcast: a retry may start at once
        // Usually another attempt's transaction landed first and this send was refused as a repeat: then the
        // step is in place and this attempt carries on.
        if (!(await chain.isDone(net, easUid, name))) throw e;
        sent = null;
      }
      hash = sent ?? "0x"; // "0x" = already in place on-chain, nothing sent
      await save({ [field]: hash });
      unsavedSend = false;
    }
    if (hash !== "0x" && (await chain.waitForTx(net, hash)) !== "success") {
      // A revert is usually a duplicate of a step another attempt already finished (TRWIV4 and EAS refuse repeats,
      // so it changes nothing). Check the chain read-only; never resend in the same attempt.
      if (await chain.isDone(net, easUid, name)) {
        hash = "0x";
        await save({ [field]: hash });
      } else {
        await save({ [field]: null }); // forget it: the next attempt sends the step once
        throw new Error(`${name} transaction reverted (${hash}); retry to send it again`);
      }
    }
    return hash;
  };
  try {
    // On-chain first: the listing is only marked withdrawn once the token refuses the impact.
    withdrawTx = await step(withdrawTx, () => chain.sendWithdraw(net, easUid, siteUrl(`/submission/${l.submissionId}`)), "withdrawTx");
    // Generation 5 records cannot be revoked in EAS (the resolver refuses it): the withdrawn mark is the whole stop.
    revokeTx = contractGenerationOf(net) === 5 ? "0x" : await step(revokeTx, () => chain.sendRevoke(net, easUid), "revokeTx");
  } catch (e) {
    if (e instanceof LostClaim) return fail(409, "another admin is finishing this withdrawal; try again in a few minutes");
    const error = e instanceof Error ? e.message.slice(0, 300) : "on-chain step failed";
    // Release the lease for an immediate retry, unless a transaction may be out unrecorded: then keep it, so the
    // next attempt waits out the lease instead of sending the same step again.
    if (!unsavedSend) await db.update(withdrawalRequests).set({ claimedAt: null }).where(mine);
    await logAction(db, actor, { action: "withdraw_approve", objectType: "listing", objectId: l.id, before: { requestId: r.id }, after: { withdrawTx, revokeTx }, note, error, signed: input.signed ?? null });
    return fail(502, `withdrawal not finished, retry: ${error}`);
  }
  const now = new Date();
  const finished = await db.transaction(async (tx) => {
    const rows = await tx
      .update(withdrawalRequests)
      .set({ status: "approved", decidedBy: actor.userId, decidedAt: now, decisionNote: note, withdrawTx, revokeTx, claimedAt: null })
      .where(and(mine, eq(withdrawalRequests.status, "approving")))
      .returning({ id: withdrawalRequests.id });
    if (rows.length === 0) return false; // the lease expired and another attempt took over: it finalises
    // Any pause by Regen Bazaar clears the creator's stamp, so a creator's Resume can never undo it.
    await tx.update(listings).set({ withdrawnAt: now, withdrawnReason: r.reason, active: false, pausedByCreatorAt: null, pausedByRequestAt: null }).where(eq(listings.id, l.id));
    // A partner cleanup behind the impact stays registered for good: withdrawing never frees it.
    await tx.update(externalCleanups).set({ state: "withdrawn", updatedAt: now }).where(eq(externalCleanups.impactId, l.submissionId));
    return true;
  });
  if (!finished) return fail(409, "another admin is finishing this withdrawal; try again in a few minutes");
  await logAction(db, actor, {
    action: "withdraw_approve",
    objectType: "listing",
    objectId: l.id,
    before: { requestId: r.id, active: l.active },
    after: { status: "approved", active: false, withdrawTx, revokeTx },
    note,
    signed: input.signed ?? null,
  });
  return { status: 200, body: { ok: true, status: "approved", withdrawTx, revokeTx } };
}

export async function listRequests(db: DB) {
  const rows = await db.select().from(withdrawalRequests).orderBy(desc(withdrawalRequests.createdAt)).limit(200);
  return rows.map(({ claimToken: _claim, ...r }) => r); // the claim token is the server's own lock
}
