// "Edit and send again": a creator corrects a rejected impact and sends it for tokenization once more, or answers
// a validator's request for more proof the same way (the impact is still waiting, the request is not answered yet).
// The same row is edited in place (same id, never a second report, so never a second listing); the earlier
// decisions (verifications) and the action log stay as they are. Only the creator whose wallet sent the impact
// (creator sign-in) may do it, and only while the impact is rejected or asked for more proof, and not listed. The corrected report is signed by
// that wallet like a first sending, and the new signature replaces the old one.
import { and, desc, eq } from "drizzle-orm";
import { createDeepSeekExtractor, llmConfigured, moderate, prepareSubmissionV02 } from "@rb/pipeline";
import { actionLog, impactSubmissions, listings, media, organizations, reviewState, verifications } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { COST_CATEGORIES, type CostDeclaration } from "@rb/impact-engine";
import { createRunRecorder } from "./ai-runs";
import type { SignedReport } from "./signed-report";
import { consumeNonce } from "./validator-auth";
import { DEFAULT_NETWORK_KEY, getNetwork, networkByChainId } from "./networks";
import { OLD_OTHER_PREFIX, OTHER_PREFIX, type TokenizeForm } from "./tokenize/form";
import { claimRefusal } from "./partner-claim";

type Sub = typeof impactSubmissions.$inferSelect;
export type EditResult = { status: number; body: Record<string, unknown> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The impact if `wallet` sent it and it can be sent again; otherwise the answer to give. */
async function ownRejected(db: DB, id: string, wallet: string): Promise<{ s: Sub; orgName: string; orgWallet: string } | EditResult> {
  if (!UUID.test(id)) return { status: 404, body: { error: "impact not found" } };
  const [row] = await db
    .select({ s: impactSubmissions, orgName: organizations.name, orgWallet: organizations.walletAddress })
    .from(impactSubmissions)
    .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
    .where(eq(impactSubmissions.id, id))
    .limit(1);
  // Another wallet's impact reads as not found: its existence is not told to strangers.
  if (!row || row.orgWallet.toLowerCase() !== wallet.toLowerCase()) return { status: 404, body: { error: "impact not found" } };
  const [listed] = await db.select({ id: listings.id }).from(listings).where(eq(listings.submissionId, id)).limit(1);
  if (listed) return { status: 409, body: { error: "this impact is already tokenized and cannot be sent again" } };
  const asked = row.s.status === "pending_verification" && (await awaitsAnswer(db, id));
  if (row.s.status !== "rejected" && !asked) {
    return { status: 409, body: { error: "only an impact that was not approved, or one a validator asked more proof for, can be edited and sent again", current: row.s.status } };
  }
  if (row.s.methodologyVersion !== "v0.2") return { status: 409, body: { error: "this impact was scored by an older method and cannot be sent again; send it as a new impact" } };
  return row;
}

/** The network an impact is listed on: the one it was sent on, or the default for an impact from before networks. */
const listedChainId = (s: Sub) => s.chainId ?? getNetwork(DEFAULT_NETWORK_KEY).chain.id;

const isResult = (x: unknown): x is EditResult => !!x && typeof x === "object" && "status" in x && "body" in x;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const numText = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? String(v) : "");

/** The tokenize form filled from a stored impact, as the creator sent it. Photos stay attached and are not in the form. */
export function formOf(s: Sub, orgName: string, orgWallet: string): TokenizeForm {
  const ctx = (s.context ?? {}) as Record<string, unknown>;
  const loc = (s.location ?? null) as { lat?: unknown; lon?: unknown; ecosystem?: unknown } | null;
  const reg = (s.registryDeclaration ?? null) as { standard?: unknown; serial?: unknown } | null;
  const cost = (ctx.cost ?? null) as CostDeclaration | null;
  const prefix = s.description.includes(`\n\n${OTHER_PREFIX}`) ? OTHER_PREFIX : OLD_OTHER_PREFIX;
  const at = s.description.indexOf(`\n\n${prefix}`);
  const description = at >= 0 ? s.description.slice(0, at) : s.description;
  const otherActions = at >= 0 ? s.description.slice(at + 2 + prefix.length) : "";
  return {
    description,
    title: s.title,
    orgName,
    payoutWallet: orgWallet,
    actions: Array.isArray(s.extractedActions) ? (s.extractedActions as TokenizeForm["actions"]) : [],
    actionsFromText: description, // the stored list belongs to this text: it is shown, not read again
    domain: s.domain ?? "",
    otherActions,
    country: str(ctx.country),
    ecosystem: str(ctx.ecosystem) || str(loc?.ecosystem),
    lat: typeof loc?.lat === "number" ? String(loc.lat) : "",
    lon: typeof loc?.lon === "number" ? String(loc.lon) : "",
    adjacent: ctx.adjacentToHabitat === true,
    periodStart: str(ctx.periodStart),
    periodEnd: str(ctx.periodEnd),
    links: Array.isArray(s.proofLinks) ? (s.proofLinks as unknown[]).filter((l): l is string => typeof l === "string") : [],
    photos: [],
    consent: false,
    registry: str(reg?.standard),
    serial: str(reg?.serial),
    currency: cost?.currency ?? "",
    hours: numText(cost?.volunteerHours),
    hourly: numText(cost?.hourlyValue),
    spent: cost?.spent ? Object.fromEntries(COST_CATEGORIES.map((k) => [k, numText(cost.spent?.[k])] as const).filter(([, v]) => v !== "")) : {},
    partnerId: s.claimedPartnerId ?? "",
  };
}

/** Whether `wallet` may edit and send this impact again (for showing the button; the POST checks again). */
export async function canResubmit(db: DB, id: string, wallet: string | null): Promise<boolean> {
  if (!wallet) return false;
  return !isResult(await ownRejected(db, id, wallet));
}

/** GET: the form to edit. */
export async function editForm(db: DB, id: string, wallet: string): Promise<EditResult> {
  const own = await ownRejected(db, id, wallet);
  if (isResult(own)) return own;
  const kept = await db.select({ takenAt: media.takenAt, lat: media.lat, lon: media.lon }).from(media).where(eq(media.submissionId, id));
  const network = own.s.chainId == null ? null : (networkByChainId(own.s.chainId)?.chain.name ?? null);
  return {
    status: 200,
    body: { id, form: formOf(own.s, own.orgName, own.orgWallet), photos: { count: kept.length, datedAndPlaced: kept.some((p) => p.takenAt !== null && p.lat !== null && p.lon !== null) }, network, chainId: listedChainId(own.s) },
  };
}

/**
 * POST: score the corrected impact and put it back in the validators' queue. `read` is the signed report
 * (readSignedReport, network not yet checked); `wallet` is the signed-in creator.
 */
export async function resubmit(db: DB, id: string, wallet: string, read: Extract<SignedReport, { ok: true }>): Promise<EditResult> {
  const own = await ownRejected(db, id, wallet);
  if (isResult(own)) return own;
  const b = read.body;
  const raw = read.raw;
  // The organisation and its payout wallet stay as first sent; the name is not overwritten either.
  if (read.signed.wallet !== own.orgWallet.toLowerCase() || (b.payoutWallet && b.payoutWallet.toLowerCase() !== own.orgWallet.toLowerCase())) {
    return { status: 422, body: { error: "the payout wallet cannot change when an impact is sent again: sign with the wallet that sent it" } };
  }
  // The impact stays on the network it was first sent on (an old impact without one is listed on the default
  // network, as approval and the catalogue do), and the signature names that network.
  if (read.signed.chainId !== listedChainId(own.s)) {
    return { status: 401, body: { error: "the signature was made for another network; sign it again on the impact's network" } };
  }
  if (b.claimedPartnerId) {
    const refused = await claimRefusal(db, b.claimedPartnerId, listedChainId(own.s));
    if (refused) return { status: 422, body: { error: refused } };
  }
  if (!(await consumeNonce(read.signed.nonce))) return { status: 401, body: { error: "this signature was already used or has expired; sign it again" } };

  const recorder = createRunRecorder();
  const verdict = await moderate([`Organisation: ${own.orgName}`, `Title: ${b.title}`, b.description, ...b.mediaUris, ...b.proofLinks].join("\n"), { onRun: recorder.onRun });
  if (!verdict.allowed) {
    await recorder.flush(db, null);
    return { status: 422, body: { error: `submission rejected by content check (${verdict.category}). Please describe real-world impact only.` } };
  }
  const extractor = llmConfigured() ? createDeepSeekExtractor({ onRun: recorder.onRun }) : undefined;
  let prepared;
  try {
    prepared = await prepareSubmissionV02(
      { title: b.title, description: b.description, domain: b.domain, context: b.context, mediaUris: b.mediaUris, location: b.location, proofLinks: b.proofLinks, registry: b.registry, cost: b.cost, declaredActions: b.actions, claimedPartnerId: b.claimedPartnerId, signed: { wallet: read.signed.wallet, report: read.report, message: read.message, signature: read.signature } },
      { extractor },
    );
  } catch {
    await recorder.flush(db, null);
    return { status: 500, body: { error: "processing failed" } };
  }
  const { values, iv } = prepared;
  // The form has no gallery field: links kept only in the gallery (sent through the API) stay unless a new list is given.
  if (raw.mediaUris === undefined) {
    const oldLinks = Array.isArray(own.s.proofLinks) ? (own.s.proofLinks as unknown[]) : [];
    const extra = (Array.isArray(own.s.mediaUris) ? (own.s.mediaUris as unknown[]) : []).filter((u): u is string => typeof u === "string" && !oldLinks.includes(u));
    values.mediaUris = [...new Set([...values.mediaUris, ...extra])].slice(0, 5);
  }
  // One transaction: the impact, its review state and the log line change together or not at all. Only from the
  // status it was read in, and an answer to a request only while that request is still open: a second click or a
  // validator's decision in between changes nothing (409).
  const changed = await db.transaction(async (tx) => {
    if (own.s.status !== "rejected" && !(await awaitsAnswer(tx, id))) return false;
    const rows = await tx
      .update(impactSubmissions)
      .set({ ...values, domain: values.domain ?? null, proofChecks: null, updatedAt: new Date() })
      .where(and(eq(impactSubmissions.id, id), eq(impactSubmissions.status, own.s.status)))
      .returning({ id: impactSubmissions.id });
    if (!rows.length) return false;
    // A new round: proof pages are read again (their stored text was erased on rejection) and the impact opens afresh.
    await tx
      .update(reviewState)
      .set({
        proofStatus: "none",
        state: "waiting",
        openedBy: null,
        openedByName: null,
        openedAt: null,
        // Place names a validator typed belong to the old point; a moved pin starts without them.
        ...(JSON.stringify(own.s.location ?? null) === JSON.stringify(values.location ?? null) ? {} : { placeNames: [] }),
        updatedAt: new Date(),
      })
      .where(eq(reviewState.submissionId, id));
    // Written here, not through logAction (which never fails): the "Sent again" note depends on this line.
    await tx.insert(actionLog).values({
      actorWallet: wallet,
      action: "resubmit",
      objectType: "impact",
      objectId: id,
      before: { status: own.s.status, impactValue: own.s.ivValue, links: Array.isArray(own.s.proofLinks) ? own.s.proofLinks.length : 0 },
      after: { status: "pending_verification", impactValue: values.ivValue, links: b.proofLinks.length },
    });
    return true;
  });
  await recorder.flush(db, changed ? id : null);
  if (!changed) return { status: 409, body: { error: "this impact was already sent again" } };
  return { status: 200, body: { id, status: "pending_verification", impactValue: iv.impactValue } };
}

/**
 * Whether a validator's latest decision on this impact asks for more proof and the creator has not sent the impact
 * again since. Such an impact stays in the queue and can be edited and sent again with the proof.
 */
export async function awaitsAnswer(db: Pick<DB, "select">, id: string): Promise<boolean> {
  const [last] = await db
    .select({ decision: verifications.decision, at: verifications.createdAt })
    .from(verifications)
    .where(eq(verifications.submissionId, id))
    .orderBy(desc(verifications.createdAt))
    .limit(1);
  if (last?.decision !== "request_info") return false;
  const sent = await sentAgainAt(db, id);
  return !sent || sent < last.at;
}

/** When the creator last sent this impact again (after a rejection or a request for proof), or null. */
export async function sentAgainAt(db: Pick<DB, "select">, id: string): Promise<Date | null> {
  const [r] = await db
    .select({ at: actionLog.createdAt })
    .from(actionLog)
    .where(and(eq(actionLog.action, "resubmit"), eq(actionLog.objectId, id)))
    .orderBy(desc(actionLog.createdAt))
    .limit(1);
  return r?.at ?? null;
}
